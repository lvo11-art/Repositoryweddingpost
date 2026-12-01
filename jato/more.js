/* ---------- phone "More" sheet ---------- */
(function(){const btn=$('#moreBtn'),sheet=$('#moreSheet');if(!btn)return;const IN=['tune','mech','shop'];
  const set=o=>{sheet.hidden=!o;btn.setAttribute('aria-expanded',String(o));};
  btn.addEventListener('click',e=>{e.stopPropagation();set(sheet.hidden);});
  document.addEventListener('click',e=>{if(!sheet.hidden&&!sheet.contains(e.target)&&e.target!==btn)set(false);});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!sheet.hidden){set(false);btn.focus();}});
  const _goMore=go;go=function(s){_goMore(s);set(false);btn.toggleAttribute('aria-current',IN.includes(s));if(IN.includes(s))btn.setAttribute('aria-current','page');
    sheet.querySelectorAll('[data-s]').forEach(b=>b.toggleAttribute('aria-current',b.dataset.s===s));};})();
