import { utils, write } from 'xlsx';

export function createWorkbookFixture() {
    const workbook = utils.book_new();
    const first = utils.aoa_to_sheet([['ROSTER-CHECK-4872', null, 0], [7]]);
    first.A2.z = '0000';
    utils.book_append_sheet(workbook, first, 'Roster');
    utils.book_append_sheet(workbook, utils.aoa_to_sheet([['EVIDENCE-CHECK-1593']]), 'Evidence');
    utils.book_append_sheet(workbook, utils.aoa_to_sheet([['HIDDEN-CHECK-8347']]), 'Private');
    utils.book_set_sheet_visibility(workbook, 'Private', 1);
    return write(workbook, { bookType: 'xlsx', type: 'array', compression: true });
}
