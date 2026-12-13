import { extensionRequest } from '../../../src/workspace/extension-access.mjs';
const records = [
  ['approvals', '命令确认卡片', '通过范围检查', '接下来仍要核对会话和你的决定。', '配对端可请求确认卡片'],
  ['project-files', '项目文件', '只在本机开放', '配对设备无法浏览项目源码。', '读取项目文件仅限本机'],
  ['new-module', '未声明的操作', '默认拒绝', '新增操作必须先声明允许的访问范围。', '未声明的操作默认拒绝'],
];

// Use the actual access policy, without issuing an HTTP request.
export default async function policy(_, { browser, shot }) {
  const p = await browser.newPage({
    serviceWorkers: 'block',
    viewport: { width: 1120, height: 700 },
    deviceScaleFactor: 1.5,
    locale: 'zh-CN',
  });

  await p.route('**/*', (route) => route.abort());
  try {
    for (const [index, [id, name, result, detail, text]] of records.entries()) {
      const { access } = extensionRequest('POST', '/api/sessions/t1/extensions/' + id);
      if (access !== ['paired', 'local', 'denied'][index]) throw Error(access);
      const ink = ['#79dec6', '#ffd282', '#ff998c'][index];
      await p.setContent(
        /* HTML */ `<style>
            body {
              background: #18191b;
              margin: 0;
              color: #f3f2ed;
              font:
                16px -apple-system,
                sans-serif;
            }
            main {
              margin: 64px 80px;
            }
            header {
              display: flex;
              align-items: center;
              gap: 14px;
              color: #b4b5bb;
              font-weight: 500;
            }
            small {
              font: 15px Menlo;
              color: #a1a2ab;
              margin-left: auto;
            }
            h1 {
              font-size: 35px;
              font-weight: 550;
              letter-spacing: -1px;
              margin: 16px 0 56px;
            }
            section {
              display: grid;
              grid-template-columns: 1fr 42px 1fr 42px 1fr;
              align-items: center;
            }
            article {
              border-radius: 24px;
              background: #222327;
              border: 1px solid #36373a;
              height: 198px;
              display: flex;
              flex-direction: column;
              align-items: center;
              justify-content: center;
              gap: 10px;
            }
            b {
              font-weight: 550;
              font-size: 21px;
            }
            span {
              color: #abadb7;
              font:
                15px Menlo,
                sans-serif;
            }
            svg {
              margin-bottom: 10px;
              stroke-linecap: round;
              stroke-linejoin: round;
            }
            .edge {
              height: 1px;
              background: #666a73;
            }
            .out {
              color: ${ink};
              border-color: ${ink}65;
              background: ${ink}0d;
            }
            .out span {
              color: ${ink};
            }
            footer {
              margin-top: 62px;
              border-top: 1px solid #36373a;
              padding-top: 30px;
              font-size: 20px;
              display: flex;
              align-items: center;
              gap: 14px;
            }
            i {
              color: ${ink};
              font: 17px Menlo;
            }
            em {
              font-size: 16px;
              color: #a9acb7;
              font-style: normal;
              margin-left: auto;
            }
          </style>
          <main>
            <header>SuperA　/　配对设备 <small>机制图解 · 0${index + 1} / 03</small></header>
            <h1>远程设备可以请求什么？</h1>
            <section>
              ${[
                [
                  '配对设备',
                  'LAN · SSH',
                  'M7 2h10a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1ZM11 19h2',
                ],
                [name, id, 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z'],
                [
                  result,
                  access.toUpperCase(),
                  [
                    'M12 2 3 6v6q1 6 9 10 8-4 9-10V6zM8 12l3 3 5-6',
                    'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
                    'M3 12a9 9 0 1 1 18 0 9 9 0 1 1-18 0M6 6l12 12',
                  ][index],
                ],
              ]
                .map(
                  ([a, c, d], j) =>
                    '<article class="' +
                    (j === 2 ? 'out' : '') +
                    '"><svg width="40" height="40" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5" fill="none"><path d="' +
                    d +
                    '"/></svg><b>' +
                    a +
                    '</b><span>' +
                    c +
                    '</span></article>',
                )
                .join('<div class="edge"></div>')}
            </section>
            <footer><i>→</i>${detail}<em>扩展访问规则演示</em></footer>
          </main>`,
      );
      await shot(p, text, null);
    }
  } finally {
    await p.close();
  }
}
