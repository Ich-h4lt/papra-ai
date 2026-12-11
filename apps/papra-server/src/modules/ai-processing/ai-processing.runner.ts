import type { Database } from '../app/database/database.types';
import type { Config } from '../config/config.types';
import type { Logger } from '../shared/logger/logger';
import type { GenerateAiProcessingResponse } from './ai-processing.usecases';
import { createDocumentsRepository } from '../documents/documents.repository';
import { createLogger } from '../shared/logger/logger';
import { createTagsRepository } from '../tags/tags.repository';
import { AI_PROCESSING_STATUSES } from './ai-processing.constants';
import { createAiProcessingRepository } from './ai-processing.repository';
import {
  createGenerateAiProcessingResponse,
  describeAiProcessingError,
  generateAiProcessingSuggestion,
  getOrganizationAiProcessingSettings,
  isAiProcessingEnabled,
} from './ai-processing.usecases';

type Job = {
  id: string;
  documentId: string;
  organizationId: string;
  modelId: string | null;
  reasoningEffort: string | null;
};

// Works through the queued suggestions with a fixed number of parallel AI requests, outside of
// Papra's task worker (which runs one task at a time) so that long AI requests do not delay
// content extraction or tagging rules. State lives in the database: after a restart, running
// jobs are queued again. Meant for a single worker process.
export function createAiProcessingRunner({
  db,
  config,
  generateResponse = createGenerateAiProcessingResponse({ config }),
  logger = createLogger({ namespace: 'ai-processing' }),
  getNow = () => new Date(),
}: {
  db: Database;
  config: Config;
  generateResponse?: GenerateAiProcessingResponse;
  logger?: Logger;
  getNow?: () => Date;
}) {
  const aiProcessingRepository = createAiProcessingRepository({ db });
  const documentsRepository = createDocumentsRepository({ db });
  const tagsRepository = createTagsRepository({ db });
  const { concurrency, pollIntervalMs, timeoutSeconds } = config.aiProcessing;

  const runningJobs = new Map<string, { controller: AbortController; promise: Promise<void> }>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let isTicking = false;
  let isStopped = false;

  async function runJob({ job, controller }: { job: Job; controller: AbortController }) {
    const startedAt = Date.now();
    const timeoutSignal = AbortSignal.timeout(timeoutSeconds * 1000);
    const signal = AbortSignal.any([controller.signal, timeoutSignal]);
    const logContext = {
      documentId: job.documentId,
      organizationId: job.organizationId,
      modelId: job.modelId,
    };

    try {
      const { document } = await documentsRepository.getDocumentById({
        documentId: job.documentId,
        organizationId: job.organizationId,
      });

      if (!document || document.isDeleted) {
        await aiProcessingRepository.failJob({
          jobId: job.id,
          error: 'The document no longer exists',
          durationMs: Date.now() - startedAt,
          now: getNow(),
        });

        return;
      }

      if (!job.modelId) {
        throw new Error('No model');
      }

      const [{ tags }, { settings }] = await Promise.all([
        tagsRepository.getOrganizationTags({ organizationId: job.organizationId }),
        getOrganizationAiProcessingSettings({
          organizationId: job.organizationId,
          aiProcessingRepository,
        }),
      ]);

      const { suggestion, inputTokens, outputTokens } = await generateAiProcessingSuggestion({
        document: { name: document.name, content: document.content },
        tags,
        settings,
        modelId: job.modelId,
        reasoningEffort: job.reasoningEffort,
        config,
        signal,
        generateResponse,
        now: getNow(),
      });

      const durationMs = Date.now() - startedAt;
      const { isUpdated } = await aiProcessingRepository.completeJob({
        jobId: job.id,
        suggestion,
        durationMs,
        inputTokens,
        outputTokens,
        now: getNow(),
      });

      // Field presence and counts only, never document content or the suggestion itself
      logger.info(
        {
          ...logContext,
          durationMs,
          inputTokens,
          outputTokens,
          isStored: isUpdated,
          hasDate: Boolean(suggestion.date),
          hasType: Boolean(suggestion.type),
          hasWho: Boolean(suggestion.whoTagId),
          tagsCount: suggestion.tagIds.length,
          newTagsCount: suggestion.newTags.length,
        },
        'AI processing suggestion created',
      );
    } catch (error) {
      const durationMs = Date.now() - startedAt;

      if (controller.signal.aborted) {
        logger.info({ ...logContext, durationMs }, 'AI processing request cancelled');

        return;
      }

      const message = describeAiProcessingError({
        error,
        isTimeout: timeoutSignal.aborted,
        timeoutSeconds,
      });

      await aiProcessingRepository
        .failJob({ jobId: job.id, error: message, durationMs, now: getNow() })
        .catch((failError) =>
          logger.error(
            { ...logContext, error: failError },
            'Could not store AI processing failure',
          ),
        );

      logger.warn(
        {
          ...logContext,
          durationMs,
          reason: message,
          errorName: error instanceof Error ? error.name : 'unknown',
        },
        'AI processing request failed',
      );
    }
  }

  async function abortCancelledJobs() {
    if (runningJobs.size === 0) {
      return;
    }

    const { statuses } = await aiProcessingRepository.getJobsStatuses({
      jobIds: [...runningJobs.keys()],
    });

    for (const [jobId, { controller }] of runningJobs) {
      if (statuses.get(jobId) !== AI_PROCESSING_STATUSES.RUNNING) {
        controller.abort();
      }
    }
  }

  async function tick() {
    if (isTicking || isStopped) {
      return;
    }

    isTicking = true;

    try {
      await abortCancelledJobs();

      const { jobs } = await aiProcessingRepository.claimQueuedJobs({
        limit: concurrency - runningJobs.size,
        now: getNow(),
      });

      for (const job of jobs) {
        const controller = new AbortController();
        const promise = runJob({ job, controller }).finally(() => runningJobs.delete(job.id));

        runningJobs.set(job.id, { controller, promise });
      }
    } catch (error) {
      logger.error({ error }, 'AI processing queue check failed');
    } finally {
      isTicking = false;
    }
  }

  return {
    tick,

    async start() {
      if (!isAiProcessingEnabled({ config })) {
        logger.debug('AI processing is disabled');

        return { isStarted: false };
      }

      const { requeuedCount } = await aiProcessingRepository.requeueRunningJobs({ now: getNow() });

      logger.info({ concurrency, timeoutSeconds, requeuedCount }, 'AI processing queue started');

      timer = setInterval(() => void tick(), pollIntervalMs);
      timer.unref?.();
      void tick();

      return { isStarted: true };
    },

    // Running requests are stopped, their jobs are queued again on the next start
    async stop() {
      isStopped = true;

      if (timer) {
        clearInterval(timer);
      }

      const running = [...runningJobs.values()];

      running.forEach(({ controller }) => controller.abort());
      await Promise.allSettled(running.map(async ({ promise }) => promise));
    },

    async waitForIdle() {
      while (runningJobs.size > 0 || isTicking) {
        await Promise.allSettled([...runningJobs.values()].map(async ({ promise }) => promise));
        await new Promise((resolve) => setImmediate(resolve));
      }
    },

    getRunningJobsCount: () => runningJobs.size,
  };
}

export type AiProcessingRunner = ReturnType<typeof createAiProcessingRunner>;

export async function startAiProcessingRunner({
  db,
  config,
  shutdownServices,
}: {
  db: Database;
  config: Config;
  shutdownServices: {
    registerShutdownHandler: (handler: { id: string; handler: () => Promise<void> }) => void;
  };
}) {
  const runner = createAiProcessingRunner({ db, config });
  const { isStarted } = await runner.start();

  if (isStarted) {
    shutdownServices.registerShutdownHandler({
      id: 'ai-processing-runner',
      handler: async () => runner.stop(),
    });
  }

  return { runner };
}
