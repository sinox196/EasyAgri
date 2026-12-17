// Portail Easy Suite : un bouton par logiciel, construit depuis apps.json.
// Les liens utilisent le nom ou l'IP tapé dans le navigateur : aucun DNS à configurer.
(function () {
  var host = window.location.hostname;
  var proto = window.location.protocol;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }

  function card(app) {
    var live = app.status === 'live';
    var c = el(live ? 'a' : 'div', 'card' + (live ? '' : ' planned'));
    if (live) c.href = proto + '//' + host + ':' + app.port + '/';
    c.appendChild(el('h2', '', app.name));
    c.appendChild(el('div', 'domain', app.domain));
    var d = el('div', 'derja', app.derja);
    d.lang = 'ar';
    d.dir = 'rtl';
    c.appendChild(d);
    c.appendChild(el('p', '', app.description));
    c.appendChild(el('span', 'cta', live ? 'Ouvrir' : 'En préparation — phase ' + app.phase));
    return c;
  }

  fetch('apps.json', { cache: 'no-store' })
    .then(function (r) { return r.json(); })
    .then(function (apps) {
      var grid = document.getElementById('apps');
      apps.forEach(function (a) { grid.appendChild(card(a)); });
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
