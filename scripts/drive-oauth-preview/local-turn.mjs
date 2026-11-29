import { readSseJson } from '../../services/providers/sse.js';
const endpoint = 'http://127.0.0.1:8080/v1/chat/completions';

export function openLocalTurn(model, sources) {
    const get = (id) => document.getElementById(id);
    const panel = get('joint');
    const inputs = sources.map(({ label, text, length }) => {
        const row = document.createElement('label');
        row.style.display = 'block';
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = true;
        const used = Array.from(text).length;
        row.append(
            box,
            document.createTextNode(
                ' ' +
                    label +
                    ' · ' +
                    used +
                    ' / ' +
                    length +
                    ' 字' +
                    (used < length ? '（仅发开头）' : '')
            )
        );
        get('sources').append(row);
        return box;
    });
    const lifecycle = new AbortController();
    const options = { signal: lifecycle.signal };
    const question = get('question'),
        confirm = get('confirm'),
        send = get('send');
    const latency = get('latency');
    const answer = get('answer'),
        scope = get('scope');
    function content() {
        const selected = sources.filter((_, index) => inputs[index].checked);
        if (!selected.length || !question.value.trim()) return '';
        return JSON.stringify(
            {
                question: question.value.trim(),
                sources: selected.map(({ label, text }) => ({ label, text })),
            },
            null,
            2
        );
    }
    function changed() {
        confirm.checked = false;
        scope.textContent = content();
        send.disabled = true;
        latency.textContent = '';
        answer.textContent = '';
    }
    get('destination').textContent = '接收地址 ' + endpoint + '，模型 ' + model;
    panel.hidden = false;
    changed();
    get('sources').addEventListener('change', changed, options);
    question.addEventListener('input', changed, options);
    confirm.addEventListener(
        'change',
        () => {
            send.disabled = !(confirm.checked && content());
        },
        options
    );
    send.addEventListener(
        'click',
        async () => {
            const message = content();
            if (send.disabled || !confirm.checked || !message || scope.textContent !== message)
                return;
            const controls = [question, confirm, ...inputs];
            controls.forEach((control) => {
                control.disabled = true;
            });
            send.disabled = true;
            confirm.checked = false;
            answer.textContent = '等待本机模型…';
            latency.textContent = '';
            const started = performance.now();
            const signal = AbortSignal.any([lifecycle.signal, AbortSignal.timeout(300000)]);
            try {
                const response = await fetch(endpoint, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'omit',
                    cache: 'no-store',
                    redirect: 'error',
                    referrerPolicy: 'no-referrer',
                    signal,
                    body: JSON.stringify({
                        model,
                        stream: true,
                        max_tokens: 512,
                        messages: [{ role: 'user', content: message }],
                    }),
                });
                if (!response.ok) throw Error();
                let reply = '';
                let first = true;
                await readSseJson(
                    response,
                    (event) => {
                        if (event.error) throw Error('Model stream error');
                        const chunk = event.choices?.[0]?.delta?.content;
                        if (typeof chunk !== 'string' || signal.aborted) return;
                        reply += chunk;
                        if (first && !reply.trim()) return;
                        if (first) {
                            latency.textContent =
                                '发送到首个正文字符：' +
                                ((performance.now() - started) / 1000).toFixed(2) +
                                ' 秒';
                            first = false;
                        }
                        answer.textContent = reply;
                    },
                    signal
                );
                if (first) throw Error('No answer text');
            } catch {
                if (!lifecycle.signal.aborted)
                    answer.textContent = '未收到可用答复。请核对本机模型、端口及允许的网页来源。';
            } finally {
                if (!lifecycle.signal.aborted)
                    controls.forEach((control) => {
                        control.disabled = false;
                    });
            }
        },
        options
    );
    return () => {
        lifecycle.abort();
        for (const input of inputs) input.parentElement.remove();
        question.value = '';
        confirm.checked = false;
        question.disabled = confirm.disabled = false;
        latency.textContent = scope.textContent = answer.textContent = '';
        panel.hidden = true;
    };
}
