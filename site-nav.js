const mount = document.getElementById("siteNav");
const links = [
  ["dashboard", "输出", "M3 5h18v14H3z M6 12h3l2-4 3 8 2-4h2"],
  ["data", "光伏", "M5 10h14l2 9H3z M4 15h16 M12 11v7 M8 22h8 M12 19v3 M12 2v2 M4 5l2 1 M20 5l-2 1 M9 8a3 3 0 0 1 6 0"],
  ["supply", "电源", "M12 3v9 M7 5a9 9 0 1 0 10 0"],
  ["settings", "设置", "M3 6h4m4 0h10M3 12h10m4 0h4M3 18h3m4 0h11 M11 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0 M17 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0 M10 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0"]
];

mount.innerHTML = `
  <style>
    #siteNav{background:#fff;color:#102438;border-bottom:1px solid #dfe5eb;font:500 14px/1.35 system-ui,"Microsoft YaHei",sans-serif}
    #siteNav .nav-inner{height:64px;width:calc(100% - 2 * clamp(16px,4vw,48px));max-width:1200px;margin:auto;display:flex;align-items:center;justify-content:space-between}
    #siteNav a{color:inherit;text-decoration:none;display:flex;align-items:center;gap:8px;white-space:nowrap}
    #siteNav .nav-brand{font-weight:700;font-size:17px}
    #siteNav .nav-brand svg{width:30px;height:30px}
    #siteNav nav{height:100%;display:flex;gap:18px}
    #siteNav nav a{position:relative;min-width:76px;color:#516274;justify-content:center;font-weight:600}
    #siteNav nav svg{width:19px;height:19px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
    #siteNav nav a:hover,#siteNav nav a[aria-current]{color:#125fd1}
    #siteNav nav a[aria-current]::after{content:"";position:absolute;inset:auto 0 0;height:3px;background:currentColor}
    #siteNav a:focus-visible{outline:2px solid #125fd1;outline-offset:1px}
    #siteNav #user{overflow:hidden;text-overflow:ellipsis;max-width:10em}
    @media(max-width:720px){
      body{padding-bottom:calc(62px + env(safe-area-inset-bottom))}
      #siteNav .nav-inner{height:52px;width:calc(100% - 28px)}
      #siteNav .nav-brand{font-size:16px}
      #siteNav .nav-brand svg{width:26px;height:26px}
      #siteNav nav{position:fixed;inset:auto 0 0;z-index:10;background:#fff;border-top:1px solid #dce3eb;height:auto;padding-bottom:env(safe-area-inset-bottom);gap:0}
      #siteNav nav a{width:25%;min-width:0;height:61px;flex-direction:column;gap:4px;font-size:12px}
      #siteNav nav svg{width:21px;height:21px}
      #siteNav nav a[aria-current]::after{inset:0 31% auto;height:2px}
      #siteNav #user{max-width:90%}
    }
  </style>
  <div class="nav-inner">
    <a class="nav-brand" href="./index.html">
      <svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" fill="#125fd1" rx="7"/><path d="M6 17h6l4-11 1 20 4-11h5" fill="none" stroke="#fff" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/></svg>能源管理终端
    </a>
    <nav aria-label="主导航">
    ${links.map(([key,label,icon])=>`<a href="${key==="supply" ? "./ra6w1.html" : "./index.html?view="+key}" data-view="${key}" ${key===mount.dataset.view?'aria-current="page"':""}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icon}"/></svg>
      <span${key==="settings"?' id="user"':""}>${label}</span>
    </a>`).join("")}
    </nav>
  </div>`;
