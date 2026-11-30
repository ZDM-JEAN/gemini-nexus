import { focusPrompt } from '../ui/prompt_focus.js';
import { readWorkbookAttachment, selectedWorkbookFile } from './workbook_attachment.js';

export class ImageManager {
    constructor(elements, callbacks = {}) {
        this.imageInput = elements.imageInput;
        this.imagePreview = elements.imagePreview;
        this.inputWrapper = elements.inputWrapper;
        this.inputFn = elements.inputFn;

        this.onUrlDrop = callbacks.onUrlDrop;
        this.onFilesChanged =
            typeof callbacks.onFilesChanged === 'function' ? callbacks.onFilesChanged : null;

        this.files = []; // Array of { base64, type, name }

        this.workbookPanel = document.createElement('div');
        this.workbookPanel.id = 'workbook-attachment-picker';
        this.workbookPanel.hidden = true;
        this.drivePanel = document.createElement('details');
        this.drivePanel.className = 'drive-preview';
        this.drivePanel.hidden = true;
        this.imagePreview.before(this.workbookPanel, this.drivePanel);
        this.initListeners();
        this.inputFn.addEventListener('input', () => this.refreshDrivePreview());
        document
            .getElementById('model-select')
            ?.addEventListener('change', () => this.refreshDrivePreview());
        this.drivePanel.addEventListener('toggle', () => this.refreshDrivePreview());
    }

    initListeners() {
        this.imageInput.addEventListener('change', (changeEvent) => {
            const files = changeEvent.target.files;
            if (files && files.length > 0) {
                Array.from(files).forEach((file) => this.handleFile(file));
                // Reset input so same file can be selected again
                this.imageInput.value = '';
            }
        });

        // Paste can provide real files, HTML image references, and plain text together.
        document.addEventListener('paste', (pasteEvent) => {
            const clipboardData =
                pasteEvent.clipboardData || pasteEvent.originalEvent.clipboardData;
            const items = clipboardData.items;
            const html = clipboardData.getData('text/html');
            const text = clipboardData.getData('text/plain');

            let handledFiles = false;
            let handledHtmlImages = false;

            for (const clipboardItem of items) {
                if (clipboardItem.kind === 'file') {
                    const file = clipboardItem.getAsFile();
                    if (file) {
                        this.handleFile(file);
                        handledFiles = true;
                    }
                }
            }

            // Only inspect HTML images when no direct files were provided, avoiding duplicates.
            if (!handledFiles && html) {
                const doc = new DOMParser().parseFromString(html, 'text/html');
                const images = doc.querySelectorAll('img');

                images.forEach((imageElement) => {
                    const src = imageElement.src;
                    if (!src) return;

                    if (src.startsWith('data:')) {
                        const match = src.match(/^data:(.+);base64,(.+)$/);
                        if (match) {
                            this.addFile(src, match[1], 'pasted_image.png');
                            handledHtmlImages = true;
                        }
                    } else if (src.startsWith('http')) {
                        if (this.onUrlDrop) {
                            this.onUrlDrop(src);
                            handledHtmlImages = true;
                        }
                    }
                });
            }

            // Preserve pasted text manually when image handling requires preventDefault().
            if (handledFiles || handledHtmlImages) {
                pasteEvent.preventDefault();
                if (text) {
                    this._insertTextAtCursor(text);
                }
            }
        });

        const dropZone = document.body;
        let dragCounter = 0;

        dropZone.addEventListener('dragenter', (dragEvent) => {
            dragEvent.preventDefault();
            dragEvent.stopPropagation();
            dragCounter++;
            this.inputWrapper.classList.add('dragging');
        });

        dropZone.addEventListener('dragleave', (dragEvent) => {
            dragEvent.preventDefault();
            dragEvent.stopPropagation();
            dragCounter--;
            if (dragCounter === 0) {
                this.inputWrapper.classList.remove('dragging');
            }
        });

        dropZone.addEventListener('dragover', (dragEvent) => {
            dragEvent.preventDefault();
            dragEvent.stopPropagation();
        });

        dropZone.addEventListener('drop', (dropEvent) => {
            dropEvent.preventDefault();
            dropEvent.stopPropagation();
            dragCounter = 0;
            this.inputWrapper.classList.remove('dragging');

            const dt = dropEvent.dataTransfer;
            const files = dt.files;
            const html = dt.getData('text/html');
            const text = dt.getData('text/plain');

            let handledFiles = false;
            let handledHtmlImages = false;

            if (files && files.length > 0) {
                Array.from(files).forEach((file) => this.handleFile(file));
                handledFiles = true;
            }

            if (!handledFiles && html) {
                const doc = new DOMParser().parseFromString(html, 'text/html');
                const images = doc.querySelectorAll('img');

                images.forEach((imageElement) => {
                    const src = imageElement.src;
                    if (!src) return;

                    // Filter out likely spacers or tracking pixels
                    if (
                        imageElement.width > 0 &&
                        imageElement.width < 50 &&
                        imageElement.height > 0 &&
                        imageElement.height < 50
                    )
                        return;

                    if (src.startsWith('data:')) {
                        const match = src.match(/^data:(.+);base64,(.+)$/);
                        if (match) {
                            this.addFile(src, match[1], 'dragged_image.png');
                            handledHtmlImages = true;
                        }
                    } else if (src.startsWith('http')) {
                        if (this.onUrlDrop) {
                            this.onUrlDrop(src);
                            handledHtmlImages = true;
                        }
                    }
                });
            }

            if (text) {
                // If we handled images, avoid inserting text if it looks like the URL of the image we just added
                // (Browsers often provide the image URL as text/plain when dragging an image)
                let skipText = false;
                if (handledHtmlImages || handledFiles) {
                    if (text.match(/^https?:\/\//) || text.startsWith('data:')) {
                        skipText = true;
                    }
                }

                if (!skipText) {
                    this._insertTextAtCursor(text);
                }
            }
        });
    }

    _insertTextAtCursor(text) {
        const input = this.inputFn;
        if (!input) return;

        if (input.selectionStart || input.selectionStart === 0) {
            const startPos = input.selectionStart;
            const endPos = input.selectionEnd;
            input.value =
                input.value.substring(0, startPos) +
                text +
                input.value.substring(endPos, input.value.length);

            input.selectionStart = startPos + text.length;
            input.selectionEnd = startPos + text.length;
        } else {
            input.value += text;
        }
        // Trigger resize/input event
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.focus();
    }

    handleFile(file) {
        if (!file) return;
        if (/\.xlsx$/i.test(file.name)) {
            void this.openWorkbook(file);
            return;
        }
        if (/\.(xls|xlsm|xlsb)$/i.test(file.name)) {
            this.showWorkbookMessage('此版本只读取 .xlsx，请用 Excel 另存为 .xlsx 后再添加。');
            return;
        }

        const reader = new FileReader();
        reader.onload = (event) => {
            this.addFile(event.target.result, file.type, file.name);
        };
        reader.readAsDataURL(file);
    }

    showWorkbookMessage(text) {
        this.workbookPanel.hidden = false;
        const status = document.createElement('p');
        status.setAttribute('role', 'status');
        status.textContent = text;
        const close = document.createElement('button');
        close.type = 'button';
        close.textContent = '取消';
        close.addEventListener('click', () => this.closeWorkbook());
        this.workbookPanel.replaceChildren(status, close);
        return status;
    }

    closeWorkbook() {
        this.workbookToken = null;
        this.workbookPanel.hidden = true;
        this.workbookPanel.replaceChildren();
    }

    hasPendingWorkbook() {
        return !!this.workbookToken;
    }

    async openWorkbook(file) {
        if (this.workbookToken) {
            const status = this.workbookPanel.querySelector('[role="status"]');
            if (status) status.textContent = '一次添加一个工作簿。请先添加或取消当前工作簿。';
            return;
        }
        const token = {};
        this.workbookToken = token;
        this.showWorkbookMessage('正在本机读取 Excel…');
        try {
            const book = await readWorkbookAttachment(file);
            if (this.workbookToken !== token) return;
            const status = this.showWorkbookMessage(
                `${book.name}：勾选要发送的工作表。隐藏表不发送（${book.hidden} 张）。选中表里的行和列（包括隐藏行列）会作为文字发给当前模型；请先确认可以分享。此轮不会启用浏览器控制或 MCP 工具。`
            );
            const selection = new Set();
            const fields = document.createElement('fieldset');
            const legend = document.createElement('legend');
            legend.textContent = 'Excel 工作表';
            fields.append(legend);
            book.sheets.forEach(({ title, range, issue }, index) => {
                const label = document.createElement('label');
                const box = document.createElement('input');
                box.type = 'checkbox';
                box.disabled = !!issue;
                box.checked = !issue;
                if (box.checked) selection.add(index);
                box.addEventListener('change', () => {
                    if (box.checked) selection.add(index);
                    else selection.delete(index);
                });
                label.append(box, ` ${title} (${range || '空表'})${issue ? '：' + issue : ''}`);
                fields.append(label, document.createElement('br'));
            });
            status.after(fields);
            const confirm = document.createElement('button');
            confirm.type = 'button';
            confirm.textContent = '添加所选工作表';
            confirm.addEventListener('click', () => {
                try {
                    const prepared = selectedWorkbookFile(book, selection);
                    const summary = book.sheets
                        .filter((_, index) => selection.has(index))
                        .map(({ title, range }) => `${title} (${range || '空表'})`);
                    this.closeWorkbook();
                    this.addFile(prepared.base64, prepared.type, prepared.name, summary);
                } catch (error) {
                    status.textContent = error.message;
                }
            });
            fields.after(confirm);
        } catch {
            if (this.workbookToken !== token) return;
            this.workbookToken = null;
            this.showWorkbookMessage(
                '无法读取此 Excel。请确认它未加密、格式为 .xlsx，且不超过 5 MiB。'
            );
        }
    }

    // Used by background response handler or direct file input
    setFile(base64, type, name) {
        this.addFile(base64, type, name);
    }

    addFile(base64, type, name, workbookSummary) {
        this.files.push({ base64, type, name, ...(workbookSummary ? { workbookSummary } : {}) });
        this._render();
        focusPrompt(this.inputFn);
    }

    addDriveExcerpt({ label, text, length }) {
        this.files.push({
            name: 'Drive · ' + label,
            type: 'text/plain',
            driveText: text,
            driveLength: length,
        });
        this._render();
        focusPrompt(this.inputFn);
    }

    removeFile(index) {
        this.files.splice(index, 1);
        this._render();
    }

    clearFile() {
        this.closeWorkbook();
        this.files = [];
        this._render();
    }

    getFiles() {
        return [...this.files];
    }

    _notifyFilesChanged() {
        if (this.onFilesChanged) {
            this.onFilesChanged(this.files.length > 0, this.getFiles());
        }
    }

    refreshDrivePreview() {
        if (this.files.some((file) => typeof file.driveText === 'string'))
            this.renderDrivePreview();
    }

    renderDrivePreview() {
        const files = this.files.filter((file) => typeof file.driveText === 'string');
        this.drivePanel.hidden = files.length === 0;
        this.drivePanel.replaceChildren();
        if (!files.length) {
            this.drivePanel.open = false;
            return;
        }
        const { files: plan, allowance } = this.getDrivePlan(files, this.inputFn.value.trim());
        const counts = plan.map((file) =>
            file.excerpt === file.driveText ? file.driveLength : Array.from(file.excerpt).length
        );
        const limited = plan.filter((file, i) => counts[i] < file.driveLength).length;
        const summary = document.createElement('summary');
        summary.textContent =
            '预览 Drive · ' +
            files.length +
            ' 份 · ' +
            (limited ? limited + ' 份无法发送全文' : '可发送全文') +
            (allowance.known ? '' : '（保守估算）');
        this.drivePanel.append(summary);
        if (!this.drivePanel.open) return;
        const content = document.createElement('div');
        content.className = 'drive-preview-content';
        for (const [index, file] of plan.entries()) {
            const sent = counts[index];
            const heading = document.createElement('div');
            heading.className = 'drive-preview-file';
            heading.textContent =
                file.name +
                ' · ' +
                sent +
                ' 字' +
                (file.driveLength > sent
                    ? ' / ' + file.driveLength + ' 字' + (sent ? '（已截断）' : '（不发送）')
                    : '（全文）');
            const preview = document.createElement('pre');
            preview.textContent = file.excerpt;
            content.append(heading, preview);
        }
        this.drivePanel.append(content);
    }

    _render() {
        this.renderDrivePreview();
        this.imagePreview.innerHTML = '';

        if (this.files.length === 0) {
            this.imagePreview.classList.remove('has-image');
            this._notifyFilesChanged();
            return;
        }

        this.imagePreview.classList.add('has-image');

        this.files.forEach((file, index) => {
            const previewItem = document.createElement('div');
            previewItem.className = 'preview-item';

            const removeButton = document.createElement('button');
            removeButton.type = 'button';
            removeButton.className = 'preview-remove-btn';
            removeButton.textContent = '✕';
            removeButton.setAttribute('aria-label', 'Remove attachment');
            removeButton.onclick = (clickEvent) => {
                clickEvent.stopPropagation();
                this.removeFile(index);
            };
            previewItem.appendChild(removeButton);

            if (file.type && file.type.startsWith('image/')) {
                const imageElement = document.createElement('img');
                imageElement.src = file.base64;
                previewItem.appendChild(imageElement);
            } else {
                const card = document.createElement('div');
                card.className = 'file-item-card';

                const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
                Object.entries({
                    viewBox: '0 0 24 24',
                    fill: 'none',
                    stroke: 'currentColor',
                    'stroke-width': '2',
                    'stroke-linecap': 'round',
                    'stroke-linejoin': 'round',
                }).forEach(([key, value]) => icon.setAttribute(key, value));

                const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                path.setAttribute(
                    'd',
                    'M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z'
                );
                const fold = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
                fold.setAttribute('points', '14 2 14 8 20 8');
                icon.append(path, fold);

                const name = document.createElement('span');
                name.textContent = file.workbookSummary
                    ? `${file.name}：${file.workbookSummary.join('、')}`
                    : file.name || 'attachment';
                if (file.workbookSummary) name.title = name.textContent;

                card.append(icon, name);
                previewItem.appendChild(card);
            }

            this.imagePreview.appendChild(previewItem);
        });

        this._notifyFilesChanged();
    }
}
