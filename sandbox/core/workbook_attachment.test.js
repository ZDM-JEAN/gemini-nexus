import { describe, expect, it } from 'vitest';
import { createWorkbookFixture } from '../../scripts/workbook-fixture.mjs';
import {
    readWorkbookAttachment,
    selectedWorkbookFile,
    splitWorkbookAttachments,
} from './workbook_attachment.js';

describe('Excel local extraction', () => {
    it('keeps both selected worksheets, locations, blanks, zeros and display formatting', async () => {
        const book = await readWorkbookAttachment(
            new File([createWorkbookFixture()], 'sample.xlsx')
        );
        expect(book.hidden).toBe(1);
        expect(book.sheets.map((sheet) => sheet.title)).toEqual(['Roster', 'Evidence']);
        const attachment = selectedWorkbookFile(book, new Set([0, 1]));
        const normal = {
            type: 'application/pdf',
            name: 'other.pdf',
            base64: 'data:application/pdf;base64,AAAA',
        };
        const outgoing = splitWorkbookAttachments('Question?', [attachment, normal]);
        expect(outgoing.files).toEqual([normal]);
        expect(outgoing.text.split('\n')[0]).toBe('Question?');
        const parsed = JSON.parse(outgoing.text.split('\n').at(-1));
        expect(parsed.sheets).toEqual([
            {
                title: 'Roster',
                range: 'A1:C2',
                rows: [
                    ['ROSTER-CHECK-4872', null, '0'],
                    ['0007', null, null],
                ],
            },
            { title: 'Evidence', range: 'A1', rows: [['EVIDENCE-CHECK-1593']] },
        ]);
        expect(outgoing.text).not.toContain('HIDDEN-CHECK');
        const subset = splitWorkbookAttachments('Question?', [
            selectedWorkbookFile(book, new Set([1])),
        ]);
        expect(subset.text).toContain('EVIDENCE-CHECK-1593');
        expect(subset.text).not.toMatch(/ROSTER-CHECK|HIDDEN-CHECK/);
        expect(() => selectedWorkbookFile(book, new Set())).toThrow();
    });

    it('rejects mislabeled non-workbooks without producing a text draft', async () => {
        await expect(
            readWorkbookAttachment(new File(['not a workbook'], 'test.xlsx'))
        ).rejects.toThrow();
    });
});
