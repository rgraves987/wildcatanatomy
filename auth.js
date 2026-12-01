/* Sign-in + background sync for every page.
   localStorage stays the primary store: the guides read/write it on every change (their own code), and this file
   only mirrors it to the server so progress follows the student across devices and the admin can see it.
   Provides window.claude.use("db"/"user") so the guides' existing sync hooks work unchanged. */
(function(){
  var APP = window.APP_ID || "anatomy";
  var TOKEN_KEY = "study-token", USER_KEY = "study-user", OWNER_KEY = "study-owner";
  var LOCAL_KEYS = ["ap-study-progress-v2", "ap-study-progress-v1"];
  var user = null, resolveUser, resolveRole;
  var userReady = new Promise(function(r){ resolveUser = r; });
  var rolePromise = new Promise(function(r){ resolveRole = r; });

  function token(){ try{ return localStorage.getItem(TOKEN_KEY); }catch(e){ return null; } }
  async function api(path, opts){
    opts = opts || {};
    var h = { "content-type": "application/json" };
    if(token()) h.authorization = "Bearer " + token();
    var res = await fetch("/api/" + path, { method: opts.method || "GET", headers: h, body: opts.body ? JSON.stringify(opts.body) : undefined });
    var data = {}; try{ data = await res.json(); }catch(e){}
    if(!res.ok){ var err = new Error(data.error || ("Request failed (" + res.status + ")")); err.status = res.status; throw err; }
    return data;
  }

  window.claude = { use: async function(name){
    if(name === "user") return { id: async function(){ return (await userReady).id; } };
    if(name === "db") return { doc: function(){ return {
      get: async function(){ await userReady; var r = await api("progress?app=" + APP);
        return { exists: !!r.exists, data: function(){ return r.exists ? r.data : null; } }; },
      set: async function(obj){ await userReady; await api("progress?app=" + APP, { method: "PUT", body: obj }); }
    }; } };
    return null;
  }};
  window.StudyAuth = { ready: userReady, role: rolePromise, api: api, signOut: signOut };

  /* ---- UI ---- */
  var css = ".sa-ov{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;background:var(--paper,#f4f7fa);color:var(--ink,#15233d);font-family:var(--body,system-ui,sans-serif)}"
  + ".sa-card{width:100%;max-width:380px;background:var(--card,#fff);border:1px solid var(--line,#d8dfe9);border-radius:16px;padding:26px}"
  + ".sa-card h2{margin:0 0 4px;font-size:24px;font-family:var(--display,inherit)}.sa-card p{margin:0 0 16px;color:var(--muted,#5b6882);font-size:15px}"
  + ".sa-card label{display:block;font-size:14px;font-weight:700;margin:12px 0 4px}"
  + ".sa-card input{width:100%;padding:11px 12px;font:inherit;border:1px solid var(--line,#d8dfe9);border-radius:10px;background:var(--paper,#f4f7fa);color:inherit}"
  + ".sa-row{display:flex;gap:10px;margin-top:18px}.sa-btn{flex:1;padding:11px 14px;font:inherit;font-weight:700;border-radius:10px;border:1px solid var(--teal,#3655c9);cursor:pointer}"
  + ".sa-pri{background:var(--teal,#3655c9);color:#fff}.sa-sec{background:transparent;color:var(--teal,#3655c9)}"
  + ".sa-msg{min-height:22px;margin-top:12px;font-size:14px}.sa-err{color:var(--bad,#b8352a)}.sa-ok{color:var(--good,#1b8048)}.sa-fine{font-size:13px;color:var(--muted,#5b6882);margin-top:10px}"
  + ".sa-chrome{display:flex;align-items:center;gap:10px;font-size:13px;color:var(--muted,#5b6882)}"
  + ".sa-chrome a,.sa-chrome button{font:inherit;font-size:13px;color:var(--teal,#3655c9);background:none;border:1px solid var(--line,#d8dfe9);border-radius:8px;padding:4px 10px;cursor:pointer;text-decoration:none}"
  + "@media(max-width:820px){.sa-email{display:none}}";
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  var ov = null;
  function msg(t, bad){ var m = document.getElementById("sa-msg"); if(m){ m.textContent = t; m.className = "sa-msg " + (bad ? "sa-err" : "sa-ok"); } }
  function showOverlay(){
    if(!ov){ ov = document.createElement("div"); ov.className = "sa-ov"; document.body.appendChild(ov); }
    ov.hidden = false;
    ov.innerHTML = '<div class="sa-card"><div class="sa-eyebrow"><i></i>A&amp;P Study Guide</div><h2>Sign in to study</h2><p>Your progress is saved to your account and follows you to any device.</p>'
      + '<label for="sa-em">Email</label><input id="sa-em" type="email" autocomplete="email">'
      + '<label for="sa-pw">Password</label><input id="sa-pw" type="password" autocomplete="current-password">'
      + '<label for="sa-cd">Class code <span style="font-weight:400">(new accounts, if you were given one)</span></label><input id="sa-cd" type="text" autocomplete="off">'
      + '<div class="sa-row"><button class="sa-btn sa-pri" id="sa-in">Sign in</button><button class="sa-btn sa-sec" id="sa-up">Create account</button></div>'
      + '<div class="sa-msg" id="sa-msg"></div><div class="sa-fine">Forgot your password? Ask your teacher to reset it.</div></div>';
    var v = function(id){ return document.getElementById(id).value.trim(); };
    async function go(path){
      var email = v("sa-em"), pw = document.getElementById("sa-pw").value;
      if(!email || !pw) return msg("Enter your email and password.", true);
      if(path === "signup" && pw.length < 8) return msg("Choose a password of at least 8 characters.", true);
      msg("One moment…");
      try{
        var r = await api(path, { method: "POST", body: { email: email, password: pw, code: v("sa-cd") } });
        try{ localStorage.setItem(TOKEN_KEY, r.token); }catch(e){}
        onSignedIn(r.user);
      }catch(e){ msg(e.message, true); }
    }
    document.getElementById("sa-in").onclick = function(){ go("login"); };
    document.getElementById("sa-up").onclick = function(){ go("signup"); };
    ["sa-em","sa-pw","sa-cd"].forEach(function(id){ document.getElementById(id).addEventListener("keydown", function(e){ if(e.key === "Enter") document.getElementById("sa-in").click(); }); });
  }

  function onSignedIn(u){
    user = u;
    try{ localStorage.setItem(USER_KEY, JSON.stringify(u)); }catch(e){}
    // A different person on this device? Keep their localStorage progress separate from the previous person's.
    var owner = null; try{ owner = localStorage.getItem(OWNER_KEY); }catch(e){}
    if(owner && owner !== u.id){
      LOCAL_KEYS.forEach(function(k){ try{ localStorage.removeItem(k); }catch(e){} });
      try{ localStorage.setItem(OWNER_KEY, u.id); }catch(e){} location.reload(); return;
    }
    try{ localStorage.setItem(OWNER_KEY, u.id); }catch(e){}
    if(ov) ov.hidden = true;
    resolveUser(u); resolveRole(u.role); addChrome(u);
  }
  function signOut(){
    [TOKEN_KEY, USER_KEY, OWNER_KEY].concat(LOCAL_KEYS).forEach(function(k){ try{ localStorage.removeItem(k); }catch(e){} });
    location.href = "/";
  }
  function addChrome(u){
    var top = document.querySelector(".top"); if(!top || top.querySelector(".sa-chrome")) return;
    var c = document.createElement("span"); c.className = "sa-chrome";
    var h = '<span class="sa-email">' + String(u.email || "").replace(/[<>&]/g, "") + '</span>';
    if(APP === "admin") h += '<a href="/">Back to the guide</a>';
    if(u.role === "admin" && APP !== "admin") h += '<a href="/admin/">Admin</a>';
    h += '<button type="button" id="sa-out">Sign out</button>';
    c.innerHTML = h; top.appendChild(c); document.getElementById("sa-out").onclick = signOut;
  }

  async function init(){
    if(!token()){ showOverlay(); return; }
    try{
      var r = await api("me");
      onSignedIn(r.user);
    }catch(e){
      if(e.status === 401){ [TOKEN_KEY, USER_KEY].forEach(function(k){ try{ localStorage.removeItem(k); }catch(_){} }); showOverlay(); return; }
      // Offline or server hiccup: the guides still run entirely from localStorage, so let a known student in.
      var cached = null; try{ cached = JSON.parse(localStorage.getItem(USER_KEY) || "null"); }catch(_){}
      if(cached) onSignedIn(cached); else showOverlay();
    }
  }
  if(document.body) init(); else document.addEventListener("DOMContentLoaded", init);
})();
