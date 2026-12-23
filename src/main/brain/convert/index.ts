import fs from 'node:fs/promises';
import path from 'node:path';
import { docxToMarkdown } from './docx';
import { drawioToMarkdown } from './drawio';
import { mailToMarkdown, readMail, type MailMessage } from './mail';
import { pdfToMarkdown } from './pdf';
import { pptxToMarkdown } from './pptx';
import { firstHeading, type ConvertOptions, type Converted } from './types';
import { vttToMarkdown } from './vtt';
import { xlsxToMarkdown } from './xlsx';
import { xmlToMarkdown } from './xml';

export type {
  ConvertOptions,
  Converted,
  ConvertedMail,
  ConvertedImage,
  Rasterize,
} from './types';
export { ASSETS_PLACEHOLDER } from './types';
export { docxToMarkdown, pdfToMarkdown, pptxToMarkdown, xlsxToMarkdown };
export { describeContents } from './describe';
export { NOT_A_MAIL_MESSAGE } from './mail';

function plain(markdown: string): Converted {
  return {
    markdown,
    title: firstHeading(markdown),
    images: [],
    warnings: [],
    dropped: [],
    tiny: 0,
    empty: markdown.trim() === '',
  };
}

/** `mail`: a .eml/.msg already read with `readMail`, converted as it is instead of parsed again. */
export async function convertFile(
  absPath: string,
  opts: ConvertOptions = {},
  mail?: MailMessage,
): Promise<Converted | 'unsupported' | 'not-a-mail'> {
  switch (path.extname(absPath).toLowerCase()) {
    case '.pdf':
      return pdfToMarkdown(await fs.readFile(absPath), opts);
    case '.docx':
      return docxToMarkdown(await fs.readFile(absPath), opts);
    case '.pptx':
      return pptxToMarkdown(await fs.readFile(absPath), opts);
    case '.xlsx':
      return xlsxToMarkdown(await fs.readFile(absPath), opts);
    case '.drawio':
      return drawioToMarkdown(await fs.readFile(absPath, 'utf8'));
    case '.vtt':
      return plain(vttToMarkdown(await fs.readFile(absPath, 'utf8')));
    case '.xml':
      return plain(xmlToMarkdown(await fs.readFile(absPath, 'utf8')));
    case '.eml':
    case '.msg': {
      const msg =
        mail ??
        (await readMail(await fs.readFile(absPath), path.extname(absPath)));
      return msg === 'not-a-mail' ? msg : mailToMarkdown(msg, opts);
    }
    case '.md':
    case '.txt':
      return plain(await fs.readFile(absPath, 'utf8'));
    default:
      return 'unsupported';
  }
}
