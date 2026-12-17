// Portail Easy Suite : on choisit son logiciel, on tape son identifiant, on arrive dans le logiciel.
//
// Le formulaire est posté au logiciel choisi (route /portail/connexion), qui ouvre la session sur son
// propre domaine puis affiche son accueil ; le portail ne voit ni ne garde aucun mot de passe.
// Adresses : config.json si présent (essai en ligne, un domaine par logiciel), sinon la machine tapée
// dans le navigateur avec le port du logiciel (serveur local, aucun DNS à configurer).
(function () {
  var host = window.location.hostname;
  var proto = window.location.protocol;
  var EMAIL_KEY = 'easy_portal_email';
  var ERRORS = {
    identifiants: 'E-mail ou mot de passe incorrect.',
    bloque: 'Compte désactivé ou bloqué : voyez l’administrateur du logiciel.',
    trop: 'Trop d’essais : patientez une minute puis réessayez.',
    indisponible: 'Le logiciel ne répond pas pour le moment. Réessayez dans un instant.',
    formulaire: 'Saisissez votre e-mail et votre mot de passe.',
  };

  var apps = [];
  var links = {};
  var dialog = document.getElementById('login');
  var form = document.getElementById('login-form');
  var title = document.getElementById('login-title');
  var subtitle = document.getElementById('login-subtitle');
  var error = document.getElementById('login-error');
  var email = document.getElementById('login-email');
  var password = document.getElementById('login-password');
  var direct = document.getElementById('login-direct');

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }

  function urlOf(app) {
    var u = links[app.id];
    return (u ? u.replace(/\/+$/, '') : proto + '//' + host + ':' + app.port) + '/';
  }

  function remembered() {
    try { return window.localStorage.getItem(EMAIL_KEY) || ''; } catch (e) { return ''; }
  }

  function openLogin(app, code) {
    var base = urlOf(app);
    title.textContent = app.name;
    subtitle.textContent = app.domain + ' · ' + app.derja;
    form.action = base + 'portail/connexion';
    direct.href = base;
    error.textContent = code ? (ERRORS[code] || ERRORS.indisponible) : '';
    error.hidden = !code;
    if (!email.value) email.value = remembered();
    password.value = '';
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    (email.value ? password : email).focus();
  }

  function card(app) {
    var live = app.status === 'live';
    var c = el(live ? 'a' : 'div', 'card' + (live ? '' : ' planned'));
    if (live) {
      c.href = urlOf(app);
      c.addEventListener('click', function (ev) {
        if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button !== 0) return; // nouvel onglet : ouverture directe
        ev.preventDefault();
        openLogin(app);
      });
    }
    c.appendChild(el('h2', '', app.name));
    c.appendChild(el('div', 'domain', app.domain));
    var d = el('div', 'derja', app.derja);
    d.lang = 'ar';
    d.dir = 'rtl';
    c.appendChild(d);
    c.appendChild(el('p', '', app.description));
    c.appendChild(el('span', 'cta', live ? 'Se connecter' : 'En préparation — phase ' + app.phase));
    return c;
  }

  form.addEventListener('submit', function () {
    try { window.localStorage.setItem(EMAIL_KEY, email.value.trim()); } catch (e) { /* stockage indisponible */ }
    form.querySelector('button[type=submit]').disabled = true;
  });
  document.getElementById('login-cancel').addEventListener('click', function () {
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  });
  window.addEventListener('pageshow', function () {
    form.querySelector('button[type=submit]').disabled = false; // retour arrière après un envoi
  });

  function optionalJson(path) {
    return fetch(path, { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  }

  Promise.all([optionalJson('config.json'), fetch('apps.json', { cache: 'no-store' }).then(function (r) { return r.json(); })])
    .then(function (res) {
      var config = res[0] || {};
      links = config.apps || {};
      if (config.label) document.getElementById('where').textContent = config.label;
      apps = res[1];
      var grid = document.getElementById('apps');
      apps.forEach(function (a) { grid.appendChild(card(a)); });

      // Retour d'un logiciel après un échec : on rouvre son formulaire avec le motif.
      var q = new URLSearchParams(window.location.search);
      var failed = apps.filter(function (a) { return a.id === q.get('app') && a.status === 'live'; })[0];
      if (failed) {
        window.history.replaceState(null, '', window.location.pathname);
        openLogin(failed, q.get('erreur') || 'indisponible');
      }
    });

  var pill = document.getElementById('hub');
  function checkHub() {
    fetch('/etat/hub', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error(); })
      .then(function () { pill.className = 'pill pill-ok'; pill.textContent = 'Liaison entre logiciels : OK'; })
      .catch(function () { pill.className = 'pill pill-ko'; pill.textContent = 'Liaison entre logiciels : interrompue (les données attendent, rien n’est perdu)'; });
  }
  checkHub();
  setInterval(checkHub, 30000);
})();
