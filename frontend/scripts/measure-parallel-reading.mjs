import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const BASE = process.env.BASE ?? 'http://127.0.0.1:3200';
const CHROME = process.env.CHROME ?? 'google-chrome';

export async function withChrome(fn) {
  const profile = await mkdtemp(join(tmpdir(), 'proofreader-parallel-'));
  const child = spawn(
    CHROME,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--disable-background-networking',
      '--disable-features=OverlayScrollbar',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  const exited = new Promise((resolve) => {
    child.once('error', resolve);
    child.once('exit', resolve);
  });
  let ws;
  try {
    let port;
    for (let i = 0; i < 80 && !port; i++) {
      if (child.exitCode !== null) throw new Error(`Chromium exit ${child.exitCode}`);
      try {
        port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0];
      } catch {
        await delay(50);
      }
    }
    assert(port, 'Chromium debug port did not open');
    const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    ws = new WebSocket(targets.find((target) => target.type === 'page').webSocketDebuggerUrl);
    const pending = new Map();
    const handlers = new Map();
    let next = 0;
    ws.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.id) pending.get(message.id)?.(message);
      else handlers.get(message.method)?.(message.params);
    };
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });
    function send(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = ++next;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP timeout: ${method}`));
        }, 10000);
        pending.set(id, (response) => {
          clearTimeout(timer);
          pending.delete(id);
          if (response.error) reject(new Error(`${method}: ${response.error.message}`));
          else resolve(response.result);
        });
        ws.send(JSON.stringify({ id, method, params }));
      });
    }
    async function evaluate(expression) {
      const response = await send('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      if (response.exceptionDetails)
        throw new Error(
          response.exceptionDetails.exception?.description ?? response.exceptionDetails.text,
        );
      return response.result.value;
    }
    const size = (width, height) =>
      send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        mobile: false,
        deviceScaleFactor: 1,
      });
    async function wait(expression) {
      for (let i = 0; i < 100; i++) {
        if (await evaluate(expression)) return;
        await delay(80);
      }
      throw new Error(`Browser condition timed out: ${expression}`);
    }
    const screenshot = async (path) => {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      await writeFile(path, Buffer.from(data, 'base64'));
    };
    await send('Page.enable');
    await fn({
      send,
      evaluate,
      size,
      wait,
      screenshot,
      on: (event, handler) => handlers.set(event, handler),
    });
  } finally {
    ws?.close();
    child.kill();
    await Promise.race([exited, delay(2500)]);
    await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 });
  }
}

const A = 21;
const B = 34;
const passage = (before, landmarks, after) => [before, ...landmarks, after];
const repeat = (text, n) => (text + ' ').repeat(n).trim();
const fillerA = 'Редактор дочитал доклад и пометил в тетради места, к которым нужно вернуться.';
const fillerB = 'The reporters compared their notes across the room before the discussion resumed.';
const extra = repeat('В стенограмме здесь сохранился самостоятельный фрагмент выступления.', 42);

function fixture() {
  const a = [
    passage(
      repeat(fillerA, 18),
      [
        ['one', 'Первая отмеченная фраза'],
        ['guess1', 'Первое контрольное место'],
      ],
      repeat(fillerA, 17),
    ),
    passage(repeat(fillerA, 5), [['gap-from', 'Вставка начинается']], extra),
    passage('', [['gap-to', 'Вставка заканчивается']], repeat(fillerA, 9)),
    passage(
      repeat(fillerA, 9),
      [
        ['two', 'Вторая отмеченная фраза'],
        ['guess2', 'Второе контрольное место'],
      ],
      repeat(fillerA, 14),
    ),
    passage(repeat(fillerA, 16), [['three', 'Третья отмеченная фраза']], repeat(fillerA, 24)),
  ];
  const b = [
    passage(
      'Opening paragraph in this edition. ' + repeat(fillerB, 12),
      [['one', 'First marked sentence']],
      repeat(fillerB, 7),
    ),
    passage(
      repeat(fillerB, 18),
      [
        ['guess1', 'First observation'],
        ['gap-at', 'The main speech continues'],
      ],
      repeat(fillerB, 8),
    ),
    passage(repeat(fillerB, 5), [['two', 'Second marked sentence']], repeat(fillerB, 21)),
    passage(repeat(fillerB, 12), [['guess2', 'Second observation']], repeat(fillerB, 5)),
    passage(repeat(fillerB, 14), [['three', 'Third marked sentence']], repeat(fillerB, 27)),
  ];
  const values = {};
  const contents = [a, b].map((blocks, side) => {
    const field = side ? 'b' : 'a';
    const html = blocks
      .map((segments, block) => {
        const text = segments
          .map((segment) => (Array.isArray(segment) ? segment[1] : segment))
          .filter(Boolean)
          .join(' ');
        const hash = createHash('sha256').update(text).digest('hex');
        let offset = 0;
        const markup = segments
          .filter(Boolean)
          .map((segment) => {
            const length = Array.isArray(segment) ? segment[1].length : segment.length;
            const start = offset;
            offset += length + 1;
            if (!Array.isArray(segment)) return segment;
            const [name, phrase] = segment;
            values[name] ??= {};
            values[name][field] = { page: 1, block, hash, offset: start };
            return `<span data-measure="${name}">${phrase}</span>`;
          })
          .join(' ');
        return `<p style="line-height:${side ? 2 : 1.4}">${markup}${block === 0 ? '<a id="ref" class="footnote-ref" href="#fn">1</a>' : ''}</p>`;
      })
      .join('');
    return {
      pages: [{ page_number: 1, blank: false, html }],
      footnotes_html: `<section class="footnotes"><ol><li id="fn">Note ${field}<a href="#ref">↩</a></li></ol></section>`,
    };
  });
  const publications = [A, B].map((id, i) => ({
    publication: {
      id,
      work_id: id,
      title: i ? 'Published report' : 'Стенограмма доклада',
      authors: [],
      work_title: 'Сборник',
      path: `/works/${id}/chapters/${id}`,
    },
    language: i ? 'en' : 'ru',
    kind: 'unknown',
    extent: 'unknown',
    translator: '',
  }));
  const map = {
    format: 1,
    revision: 1,
    status: 'ready',
    points: [values.one, values.two, values.three],
    gaps: [
      {
        from: { a: values['gap-from'].a, b: values['gap-at'].b },
        to: { a: values['gap-to'].a, b: values['gap-at'].b },
      },
    ],
    start: null,
    end: null,
  };
  return new Map([
    [
      '/api/compositions/1',
      {
        id: 1,
        title: 'Опыт чтения',
        date_text: '',
        authors: [],
        publication_count: 2,
        publications,
      },
    ],
    [`/api/compositions/1/parallel/${A}/${B}`, map],
    ...[A, B].flatMap((id, i) => [
      [`/api/works/${id}`, { id, page_offset: 0 }],
      [`/api/works/${id}/chapters/${id}/pages`, contents[i]],
    ]),
  ]);
}

export const inBrowser = `(() => {
  const panes = () => [...document.querySelectorAll('.parallel-pane')];
  const pane = id => panes().find(node => +node.dataset.chapterId === id);
  const root = id => pane(id).querySelector('.parallel-pane-scroll');
  const midpoint = rect => rect.top + rect.height / 2;
  const guide = id => root(id).getBoundingClientRect().top + Math.round(root(id).clientHeight/4);
  const marker = (id,name) => pane(id).querySelector('[data-measure="'+name+'"]');
  const glyph = node => {
    const range = document.createRange();
    range.setStart(node.firstChild,0);
    range.setEnd(node.firstChild,1);
    return range.getClientRects()[0];
  };
  const measure = (id,name) => {
    const el = marker(id,name), rect = glyph(el);
    return { y: midpoint(rect), error: Math.abs(midpoint(rect)-guide(id)),
      line: parseFloat(getComputedStyle(el).lineHeight), scroll: root(id).scrollTop };
  };
  const target = (id,name) => root(id).scrollTop + measure(id,name).y - guide(id);
  const tops = () => panes().map(node => node.querySelector('.parallel-pane-scroll').scrollTop);
  const scroll = (id,top,type='wheel') => {
    root(id).dispatchEvent(new Event(type));
    root(id).scrollTop = top;
  };
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const settle = async (n=6) => { for(let i=0;i<n;i++) await frame(); };
  const button = text => [...document.querySelectorAll('button')].find(el => el.textContent.trim()===text);
  window.parallelMeasure = {panes,pane,root,guide,marker,glyph,measure,target,tops,scroll,frame,settle,button};
})()`;

async function measure() {
  await withChrome(async ({ send, evaluate, wait, size, on, screenshot }) => {
    const responses = fixture();
    let interceptionError;
    on('Fetch.requestPaused', (event) => {
      const url = new URL(event.request.url);
      const data = responses.get(url.pathname) ?? {};
      void send('Fetch.fulfillRequest', {
        requestId: event.requestId,
        responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
        body: Buffer.from(JSON.stringify(data)).toString('base64'),
      }).catch((error) => {
        interceptionError = error;
      });
    });
    await send('Fetch.enable', { patterns: [{ urlPattern: `${BASE}/api/*` }] });
    await size(1440, 900);
    const result = await send('Page.navigate', {
      url: `${BASE}/compositions/1/parallel?left=${A}&right=${B}`,
    });
    assert(!result.errorText, result.errorText);
    await wait(
      "document.querySelectorAll('[data-measure]').length > 8 && document.body.innerText.includes('Прокрутка связана')",
    );
    await evaluate(inBrowser);
    await evaluate(`(async () => {
      await document.fonts.ready;
      await parallelMeasure.settle(12);
      document.querySelectorAll('.feature-hint-close').forEach(button=>button.click());
    })()`);

    async function anchor(source, target, name) {
      return evaluate(`(async () => { const p=parallelMeasure;
        p.scroll(${source},p.target(${source},'${name}'));
        await p.settle();
        return [p.measure(${source},'${name}'),p.measure(${target},'${name}')];
      })()`);
    }

    for (const [width, height] of [
      [1440, 900],
      [900, 800],
      [390, 844],
    ]) {
      await size(width, height);
      await evaluate('parallelMeasure.settle(10)');
      const layout = await evaluate(`(() => {
        const [a,b] = parallelMeasure.panes().map(node=>node.getBoundingClientRect());
        return {width:innerWidth,height:innerHeight,horizontal:document.documentElement.scrollWidth,
          beside:Math.round(a.top)===Math.round(b.top),visible:b.bottom<=innerHeight+1};
      })()`);
      assert.deepEqual(layout, {
        width,
        height,
        horizontal: width,
        beside: width >= 900,
        visible: true,
      });
      let maxError = 0;
      let minLine = Infinity;
      for (const [source, target, names] of [
        [A, B, ['one', 'two', 'three']],
        [B, A, ['three', 'two', 'one']],
      ]) {
        for (const name of names) {
          const [leading, following] = await anchor(source, target, name);
          assert(
            leading.error <= 1,
            `Source place at ${width}/${name}: ${JSON.stringify(leading)}`,
          );
          assert(
            following.error <= following.line,
            `Target place at ${width}/${name}: ${JSON.stringify(following)}`,
          );
          maxError = Math.max(maxError, following.error);
          minLine = Math.min(minLine, following.line);
        }
      }
      const behavior = await evaluate(`(async () => {
        const p=parallelMeasure;
        const from=p.target(${A},'gap-from'),to=p.target(${A},'gap-to');
        const wait=[];
        for(const portion of [0.2,0.5,0.8,0.5,0.2]){
          p.scroll(${A},from+portion*(to-from)); await p.settle(3); wait.push(p.root(${B}).scrollTop);
        }
        const quiet=[];
        for(let i=0;i<10;i++){await p.frame();quiet.push(p.tops().join('/'));}
        p.button('Прокрутка связана').click();
        await p.settle();
        const off=p.root(${B}).scrollTop;
        p.scroll(${A},p.target(${A},'one'));
        await p.settle();
        const still=p.root(${B}).scrollTop;
        p.button('Связать прокрутку').click();
        await p.settle();
        const resumed=p.root(${B}).scrollTop;
        return {gap:Math.max(...wait)-Math.min(...wait),quiet:new Set(quiet).size,off,still,resumed};
      })()`);
      assert(behavior.gap <= 1, JSON.stringify(behavior));
      assert.equal(behavior.quiet, 1, JSON.stringify(behavior));
      assert.equal(behavior.still, behavior.off);
      assert(Math.abs(behavior.resumed - behavior.off) > 1);
      console.log(
        JSON.stringify({
          width,
          height,
          anchors: ['one', 'two', 'three'],
          directions: 'a→b,b→a',
          maxError,
          minLine,
          gapMovement: behavior.gap,
          quietFrames: 10,
          unlinkedMovement: behavior.still - behavior.off,
        }),
      );
      if (process.env.SHOTS) await screenshot(join(process.env.SHOTS, `synthetic-${width}.png`));
    }

    const skip = await evaluate(`(async () => {
      const p=parallelMeasure;
      const at=p.target(${B},'gap-at');
      p.scroll(${B},at-35);
      await p.settle(6);
      p.scroll(${B},at+35);
      await p.settle(6);
      const button=p.button('Прочитать пропущенный участок');
      if (!button) return null;
      button.click();
      await p.settle(6);
      return { independent:!!p.button('Связать прокрутку'), location:p.measure(${A},'gap-from') };
    })()`);
    assert(skip?.independent && skip.location.error <= skip.location.line, JSON.stringify(skip));
    await evaluate(
      "parallelMeasure.button('Связать прокрутку').click(); parallelMeasure.settle(8)",
    );
    await anchor(A, B, 'one');
    const touch = await evaluate(`(() => {
      const root=parallelMeasure.root(${B}), box=root.getBoundingClientRect();
      return {x:Math.round(box.left+box.width/2),y:Math.round(box.bottom-25),tops:parallelMeasure.tops()};
    })()`);
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    await send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: touch.x, y: touch.y }],
    });
    for (const delta of [30, 60, 90]) {
      await send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: touch.x, y: touch.y - delta }],
      });
      await evaluate('parallelMeasure.settle(2)');
    }
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await evaluate('parallelMeasure.settle(28)');
    const touchEnd = await evaluate('parallelMeasure.tops()');
    assert(
      touchEnd[0] > touch.tops[0] && touchEnd[1] > touch.tops[1],
      JSON.stringify({ touch, touchEnd }),
    );
    await send('Emulation.setTouchEmulationEnabled', { enabled: false });

    await anchor(A, B, 'two');
    const rotated = await evaluate(`parallelMeasure.measure(${A},'two')`);
    await size(844, 390);
    await evaluate('parallelMeasure.settle(14)');
    let preservation = await evaluate(`parallelMeasure.measure(${A},'two')`);
    assert(
      preservation.error <= preservation.line,
      `Rotation: ${JSON.stringify({ rotated, preservation })}`,
    );
    await evaluate(
      "document.documentElement.style.setProperty('--reading-size','22px'); parallelMeasure.settle(12)",
    );
    preservation = await evaluate(`parallelMeasure.measure(${A},'two')`);
    assert(preservation.error <= preservation.line, `Font resize: ${JSON.stringify(preservation)}`);
    const swap = await evaluate(`(async () => {
      const p=parallelMeasure, old=p.root(${A}), top=old.scrollTop;
      const menu=document.querySelector('.parallel-more');
      menu.querySelector('summary').click();
      menu.querySelector('button').click(); await p.settle();
      return {order:p.panes().map(el=>+el.dataset.chapterId),same:p.root(${A})===old,delta:Math.abs(old.scrollTop-top)};
    })()`);
    assert.deepEqual(swap.order, [B, A]);
    assert(swap.same && swap.delta <= 1, JSON.stringify(swap));

    const keyboardStart = await evaluate(`(() => {
      const p=parallelMeasure; p.root(${B}).focus({preventScroll:true}); return p.tops();
    })()`);
    await send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'PageDown',
      code: 'PageDown',
      windowsVirtualKeyCode: 34,
    });
    await send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'PageDown',
      code: 'PageDown',
      windowsVirtualKeyCode: 34,
    });
    await evaluate('parallelMeasure.settle(25)');
    const keyboardEnd = await evaluate('parallelMeasure.tops()');
    assert(keyboardEnd[0] > keyboardStart[0] && keyboardEnd[1] > keyboardStart[1]);

    await size(900, 800);
    await evaluate('parallelMeasure.settle(16)');
    const grab = await evaluate(`(async () => {
      const p=parallelMeasure; p.scroll(${A},p.root(${A}).scrollHeight*0.46,'wheel'); await p.settle(14);
      const root=p.root(${B}), box=root.getBoundingClientRect();
      const height=root.clientHeight;
      const thumb=Math.max(16,height*height/root.scrollHeight);
      const y=box.top+root.scrollTop/(root.scrollHeight-height)*(height-thumb)+thumb/2;
      return {x:Math.round(box.right-5),y:Math.round(y),start:root.scrollTop,gutter:root.offsetWidth-root.clientWidth};
    })()`);
    assert(grab.gutter > 0, 'Chromium scrollbar has no gutter');
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: grab.x, y: grab.y });
    await send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: grab.x,
      y: grab.y,
      button: 'left',
      buttons: 1,
      clickCount: 1,
    });
    await send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: grab.x,
      y: grab.y + 45,
      button: 'left',
      buttons: 1,
    });
    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: grab.x,
      y: grab.y + 45,
      button: 'left',
      buttons: 0,
      clickCount: 1,
    });
    const handoff = await evaluate(`(async () => {
      const p=parallelMeasure; await p.settle(24);
      const b=p.root(${B}).scrollTop;
      p.root(${A}).scrollTop += 35;
      await p.settle(10);
      return {b,after:p.root(${B}).scrollTop};
    })()`);
    assert(
      handoff.b > grab.start && handoff.b === handoff.after,
      JSON.stringify({ grab, handoff }),
    );

    const note = await evaluate(`(async () => {
      const p=parallelMeasure, pane=p.pane(${B}), other=p.pane(${A});
      const sign=pane.querySelector('.footnote-ref'), top=p.root(${A}).scrollTop;
      sign.click(); await p.settle();
      const open=pane.querySelector('.parallel-note')?.textContent.includes('Note b');
      const isolated=!other.querySelector('.parallel-note');
      pane.querySelector('.parallel-note button').click();
      await p.settle();
      return {open,isolated,focus:document.activeElement===sign,still:p.root(${A}).scrollTop===top};
    })()`);
    assert.deepEqual(note, { open: true, isolated: true, focus: true, still: true });
    const sequential = await evaluate(`(async () => {
      const p=parallelMeasure;
      p.button('Сопоставить места').click();
      await p.settle(4);
      for(let i=0;i<8;i++){
        p.button('Предыдущий абзац').click();
        await p.settle(1);
      }
      p.button('Выбрать место').click();
      await p.settle(3);
      const first=document.querySelector('.parallel-picks q')?.textContent;
      p.button('Изменить последний выбор').click();
      await p.settle(3);
      const undone=!document.querySelector('.parallel-picks q');
      p.button('Отмена').click();
      await p.settle();
      return {first,undone};
    })()`);
    assert(
      sequential?.first?.startsWith('Opening paragraph in this edition.') && sequential.undone,
      JSON.stringify(sequential),
    );
    console.log(
      JSON.stringify({
        rotation: true,
        fontResize: true,
        swap: true,
        keyboard: true,
        keyboardSelection: true,
        touch: true,
        reverseGapJump: true,
        scrollbar: true,
        inertiaHandoff: true,
        footnote: true,
      }),
    );
    if (interceptionError) throw interceptionError;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await measure();
}
