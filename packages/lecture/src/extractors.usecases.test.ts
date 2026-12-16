import fs, { glob } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import mime from 'mime';
import { describe, expect, test, vi } from 'vitest';
import { extractText, extractTextFromBlob, extractTextFromFile } from './extractors.usecases';
import { getPdfPageCount } from './extractors/pdf.extractor';

const currentFile = fileURLToPath(import.meta.url);
const packageRoot = join(dirname(currentFile), '..');

const fixturesDir = await Array.fromAsync(
  glob('fixtures/*', { cwd: packageRoot, exclude: ['fixtures/_*'] }),
  (name) => join(packageRoot, name),
);

describe('extractors usecases', () => {
  describe('extractText', () => {
    test('when no extractor is found for the mimeType, the textContent is undefined', async () => {
      const { textContent, error, extractorName } = await extractText({
        arrayBuffer: new ArrayBuffer(0),
        mimeType: 'application/unknown',
      });

      expect(error).to.eql(undefined);
      expect(extractorName).to.eql(undefined);
      expect(textContent).to.eql(undefined);
    });

    test('when an error occurs during extraction, the error is returned along with the extractor name and undefined textContent', async () => {
      const { textContent, error, extractorName } = await extractText({
        arrayBuffer: new ArrayBuffer(0), // empty array buffer will cause an error in the pdf extractor
        mimeType: 'application/pdf',
      });

      expect(error).to.not.eql(undefined);
      expect(error).to.be.instanceOf(Error);
      expect(extractorName).to.eql('pdf');
      expect(textContent).to.eql(undefined);
    });

    describe('text is extracted from fixtures files', async () => {
      test('at least one fixture file is present', () => {
        expect(fixturesDir.length).to.be.greaterThan(0);
      });

      for (const fixtureDir of fixturesDir) {
        const fixtureName = fixtureDir.split('/').filter(Boolean).pop();

        // use test.concurrent to run the tests in parallel -> need to use the provided expect
        test(
          `fixture ${fixtureName}`,
          { timeout: 20_000, concurrent: true },
          async ({ expect }) => {
            const fixtureFilesPaths = await Array.fromAsync(
              glob('*', { cwd: fixtureDir }),
              (name) => join(fixtureDir, name),
            );

            const inputFilePath = fixtureFilesPaths.find((name) =>
              name.match(/\/\d{3}\.input\.\w+$/),
            );
            const configFilePath = fixtureFilesPaths.find((name) =>
              name.match(/\/\d{3}\.config\.ts$/),
            );

            const config = configFilePath ? (await import(configFilePath)).config : undefined;

            const arrayBuffer = (await fs.readFile(inputFilePath!)).buffer as ArrayBuffer;
            const mimeType = mime.getType(inputFilePath!)!;

            const { textContent, error, extractorName, extractorType } = await extractText({
              arrayBuffer,
              mimeType,
              config: {
                ...config,
                tesseract: {
                  forceJs: true,
                  ...config?.tesseract,
                },
              },
            });

            expect(error).to.eql(undefined);
            expect(extractorName).to.not.eql(undefined, 'No extractor found for the fixture file');
            expect(extractorType).to.not.eql(undefined);

            const fixtureNumber = fixtureDir.split('/').filter(Boolean).pop()!.slice(0, 3);
            const expectedFilePath = join(fixtureDir, `${fixtureNumber}.expected.txt`);

            await expect(textContent).toMatchFileSnapshot(
              expectedFilePath,
              'Fixture does not match snapshot',
            );
          },
        );
      }
    });
  });

  describe('pdf page count and forced OCR', () => {
    const readFixture = async (path: string) =>
      (await fs.readFile(join(packageRoot, 'fixtures', path))).buffer as ArrayBuffer;

    test('the page count of a pdf is returned with the text', async () => {
      const { pageCount, extractorType } = await extractText({
        arrayBuffer: await readFixture('001-textual-pdf/001.input.pdf'),
        mimeType: 'application/pdf',
      });

      expect(extractorType).to.eql('pdf:pdf-text');
      expect(pageCount).to.eql(1);
    });

    test(
      'with forced OCR, the pages of a pdf with a text layer are read with OCR',
      { timeout: 60_000 },
      async () => {
        const { textContent, pageCount, extractorType } = await extractText({
          arrayBuffer: await readFixture('001-textual-pdf/001.input.pdf'),
          mimeType: 'application/pdf',
          config: { tesseract: { forceJs: true }, pdf: { forceOcr: true } },
        });

        expect(extractorType).to.eql('pdf:tesseract-js:forced-ocr');
        expect(pageCount).to.eql(1);
        expect(textContent).to.contain('Lorem ipsum');
      },
    );

    test('getPdfPageCount only reads the number of pages', async () => {
      expect(
        await getPdfPageCount({
          arrayBuffer: await readFixture('011-multipage-fr-scanned-pdf/011.input.pdf'),
        }),
      ).to.eql({ pageCount: 2 });
    });
  });

  describe('pdf.js warnings', () => {
    test('pdf.js warnings are not written to the console, the text is extracted as before', async () => {
      // Invented PDF with a wrong cross-reference offset: pdf.js warns "Indexing all PDF objects"
      const arrayBuffer = (
        await fs.readFile(join(packageRoot, 'fixtures/_pdfjs-warnings/broken-xref.pdf'))
      ).buffer as ArrayBuffer;
      const output: string[] = [];
      const spies = (['log', 'warn', 'info'] as const).map((method) =>
        vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
          output.push(args.map(String).join(' '));
        }),
      );

      try {
        const { textContent, pageCount, error } = await extractText({
          arrayBuffer,
          mimeType: 'application/pdf',
        });

        expect(error).to.eql(undefined);
        expect(pageCount).to.eql(3);
        expect(textContent).to.eql('PAGE 1 OF THREE PAGE 2 OF THREE PAGE 3 OF THREE');
        expect(output.filter((line) => line.includes('Warning:'))).to.eql([]);
      } finally {
        spies.forEach((spy) => spy.mockRestore());
      }
    });
  });

  describe('extractTextFromBlob', () => {
    test('extracts text from a blob instance', async () => {
      const blob = new Blob(['Hello, world!'], { type: 'text/plain' });

      const { textContent, error, extractorName } = await extractTextFromBlob({ blob });

      expect(error).to.eql(undefined);
      expect(extractorName).to.eql('text');
      expect(textContent).to.eql('Hello, world!');
    });
  });

  describe('extractTextFromFile', () => {
    test('extracts text from a file instance', async () => {
      const file = new File(['Hello, world!'], 'hello.txt', { type: 'text/plain' });

      const { textContent, error, extractorName } = await extractTextFromFile({ file });

      expect(error).to.eql(undefined);
      expect(extractorName).to.eql('text');
      expect(textContent).to.eql('Hello, world!');
    });
  });
});
