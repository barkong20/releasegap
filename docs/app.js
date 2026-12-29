(() => {
  const board = document.querySelector('.board-app');
  const log = document.querySelector('#event-log');
  const status = document.querySelector('#trace-status');
  const result = document.querySelector('#trace-result');
  const browserResult = document.querySelector('.browser-result');
  const advance = document.querySelector('#advance');
  const reset = document.querySelector('#reset');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const packet = document.querySelector('.packet');
  const branch = document.querySelector('.branch');
  const routePulse = document.querySelector('.route-pulse');
  const mockSettings = document.querySelector('#mock-settings');
  let routeMotion = null;
  let stage = 0;
  let policy = 'drop';
  let motion = null;
  function row(n, verb, path, build, code, css = '') {
    const li = document.createElement('li');
    const values = [n, verb, path, build, code];
    const classes = ['timestamp','verb','event-url','event-build','event-code ' + css];
    values.forEach((val,idx) => {
      const span = document.createElement('span'); span.className = classes[idx]; span.textContent = val; li.append(span);
    });
    return li;
  }
  function pulse() {
    motion?.cancel(); routeMotion?.cancel();
    if (reduce.matches || getComputedStyle(packet).display === 'none') return;
    motion = packet.animate([{transform:'translateX(-5px)',opacity:0},{transform:'translateX(3px)',opacity:1,offset:.35},{transform:'translateX(22px)',opacity:0}], {duration:230,easing:'cubic-bezier(.23,1,.32,1)'});
    const y=stage===0?-28:28;
    const x=65;
    routeMotion=routePulse.animate([{transform:'translate(0, 0)',opacity:0},{transform:'translate('+x+'px, 0)',opacity:1,offset:.35},{transform:'translate('+x+'px, '+y+'px)',opacity:1,offset:.58},{transform:'translate('+180+'px, '+y+'px)',opacity:0}],{duration:520,easing:'linear'});
  }
  function render(animate = false) {
    board.dataset.stage = stage;
    board.dataset.policy = policy;
    mockSettings.disabled = stage !== 1;
    const rows = [row('00','GET','/','A','200','good')];
    if(stage >= 1) rows.push(row('01','SW','Active upstream → B','B','—'));
    if(stage >= 2) {
      rows.push(row('02','GET','/assets/settings-A.js','B','404','bad'));
      if(policy === 'retain') rows.push(row('03','GET','/assets/settings-A.js','A','200','good'));
    }
    log.replaceChildren(...rows);
    log.scrollTop = log.scrollHeight;
    if(stage === 0) {
      status.textContent='READY'; result.textContent='Deploy B, then request the settings module from the old tab.';
      browserResult.textContent='Waiting for deployment'; advance.innerHTML='Deploy B <span aria-hidden="true">→</span>';
    } else if(stage === 1) {
      status.textContent='BUILD B ACTIVE'; result.textContent='The tab still uses release A. Open settings to request its old chunk.';
      browserResult.textContent='Stale tab · still running A'; advance.innerHTML='Open settings <span aria-hidden="true">→</span>';
    } else {
      const retained=policy==='retain'; status.textContent=retained?'EXPECTED SUCCESS':'EXPECTED FAILURE';
      result.textContent=retained?'The old asset is retained. The tab continues on A, with its draft intact.':'Build B lacks the old chunk. A fresh-page test would not catch this.';
      browserResult.textContent=retained?'Settings loaded · draft retained':'ChunkLoadError · settings unavailable';
      advance.innerHTML='Replay <span aria-hidden="true">↻</span>';
    }
    if (animate) pulse();
  }
  advance.addEventListener('click',event => {
    stage=stage===2?0:stage+1;
    render(event.detail>0);
  });
  mockSettings.addEventListener('click',event => {
    if(stage===1){stage=2;render(event.detail>0);advance.focus({preventScroll:true});}
  });
  reset.addEventListener('click',() => { motion?.cancel(); routeMotion?.cancel(); stage=0; render(); });
  document.querySelectorAll('input[name=policy]').forEach(input => input.addEventListener('change',()=>{
    motion?.cancel(); routeMotion?.cancel(); policy=input.value; stage=0; render();
  }));
  function setupCopy(buttonId, sourceId, statusId) {
    const copy=document.querySelector(buttonId);
    const source=document.querySelector(sourceId);
    const announcement=document.querySelector(statusId);
    let timer;
    copy.addEventListener('click', async()=>{
      const sample=source.textContent;
      try {
        if(navigator.clipboard?.writeText) await navigator.clipboard.writeText(sample);
        else {
          const temp=document.createElement('textarea'); temp.value=sample; temp.style.cssText='position:fixed;left:0;top:0;opacity:0'; document.body.append(temp);
          temp.select(); const ok=document.execCommand('copy'); temp.remove(); copy.focus();
          if(!ok) throw new Error('copy unavailable');
        }
        clearTimeout(timer); copy.textContent='Copied'; announcement.textContent='Copied to clipboard.';
        timer=setTimeout(()=>copy.textContent='Copy',1400);
      } catch {
        copy.textContent='Select text'; announcement.textContent='Copy unavailable. Select the text manually.';
        const range=document.createRange(); range.selectNodeContents(source);
        window.getSelection().removeAllRanges(); window.getSelection().addRange(range);
        clearTimeout(timer); timer=setTimeout(()=>copy.textContent='Copy',1800);
      }
    });
  }
  setupCopy('#copy','#sample','#copy-status');
  setupCopy('#copy-install','#install-command','#install-status');
  render();
})();
