export function article(label) {
    const theme = label === 'A' ? '河流流量、降水与蓄水变化' : '森林树种、光照与土壤湿度';
    return (
        '<!doctype html><meta charset=utf-8><title>LONG-' +
        label +
        '</title><main>HEAD-' +
        label +
        '-738 ' +
        Array.from(
            { length: 900 },
            (_, i) =>
                '<section><h3>调查记录 ' +
                (i + 1) +
                '</h3><p>' +
                ('样点 ' + (i + 1) + ' 的观察员记录了' + theme + '，保留各月的原始数值。').repeat(
                    3
                ) +
                '</p></section>'
        ).join('') +
        ' TAIL-' +
        label +
        '-946</main>'
    );
}
