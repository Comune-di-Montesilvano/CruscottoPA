// Selettore del tema della plancia: Automatico / Chiaro / Scuro.
// Il server rende già il tema giusto (cookie cruscotto_tema → data-tema su <html>);
// qui si gestisce il cambio dal vivo: cookie, <meta name="theme-color">, pillola e,
// se il browser lo permette, la macchia d'inchiostro (View Transition + clip-path).
(function () {
	'use strict';
	var root = document.documentElement;
	var group = document.querySelector('.tema-switch');
	// Senza selettore resta il ritorno da bfcache (pageshow, in fondo).
	var buttons = group ? Array.prototype.slice.call(group.querySelectorAll('[data-tema-scelta]')) : [];
	var scelte = buttons.map(function (b) { return b.getAttribute('data-tema-scelta'); });
	var corrente = root.dataset.tema || 'auto';

	var scuroQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
	var riduci = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

	function scuroEffettivo(tema) {
		return tema === 'scuro' || (tema === 'auto' && !!scuroQuery && scuroQuery.matches);
	}

	function salvaCookie(tema) {
		document.cookie = 'cruscotto_tema=' + tema + '; Path=/; Max-Age=31536000; SameSite=Lax' +
			(location.protocol === 'https:' ? '; Secure' : '');
	}

	// Colori della barra del browser: quelli della banda (--p-band-2, light-dark(chiaro, scuro)),
	// così non si duplicano. Fallback: le meta già in pagina.
	function coloriBarra() {
		var v = getComputedStyle(document.body).getPropertyValue('--p-band-2');
		var m = /light-dark\(\s*(#[0-9a-fA-F]{3,8})\s*,\s*(#[0-9a-fA-F]{3,8})\s*\)/.exec(v);
		if (m) return { chiaro: m[1], scuro: m[2] };
		var metas = document.querySelectorAll('meta[name="theme-color"]');
		var c = { chiaro: '', scuro: '' };
		Array.prototype.forEach.call(metas, function (el) {
			var media = el.getAttribute('media') || '';
			if (media.indexOf('dark') >= 0) c.scuro = el.content;
			else if (media.indexOf('light') >= 0) c.chiaro = el.content;
		});
		return c;
	}

	// Una sola meta senza media per chiaro/scuro; con auto le due con media, il browser segue il sistema.
	function aggiornaMeta(tema) {
		var c = coloriBarra();
		if (!c.chiaro || !c.scuro) return;
		var metas = document.querySelectorAll('meta[name="theme-color"]');
		var head = document.head;
		Array.prototype.forEach.call(metas, function (el) { el.remove(); });
		function aggiungi(colore, media) {
			var el = document.createElement('meta');
			el.name = 'theme-color';
			el.content = colore;
			if (media) el.setAttribute('media', media);
			head.appendChild(el);
		}
		if (tema === 'auto') {
			aggiungi(c.chiaro, '(prefers-color-scheme: light)');
			aggiungi(c.scuro, '(prefers-color-scheme: dark)');
		} else {
			aggiungi(tema === 'scuro' ? c.scuro : c.chiaro, '');
		}
	}

	// Selettore: aria-checked e tabindex a rotazione (roving); la pillola la sposta il CSS.
	function aggiornaSelettore(tema) {
		buttons.forEach(function (b) {
			var on = b.getAttribute('data-tema-scelta') === tema;
			b.setAttribute('aria-checked', on ? 'true' : 'false');
			b.tabIndex = on ? 0 : -1;
		});
	}

	function applica(tema) {
		root.dataset.tema = tema;
		aggiornaMeta(tema);
	}

	function raggio(x, y) {
		return Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
	}

	var inCorso = null; // transizione d'inchiostro non ancora finita

	function scegli(tema, da) {
		if (scelte.indexOf(tema) < 0 || tema === corrente) return;
		var animare = scuroEffettivo(tema) !== scuroEffettivo(corrente);
		corrente = tema;
		salvaCookie(tema);
		aggiornaSelettore(tema);
		var senzaMovimento = !!riduci && riduci.matches;
		if (!animare || senzaMovimento || typeof document.startViewTransition !== 'function') {
			applica(tema);
			return;
		}
		var r = da.getBoundingClientRect();
		var x = r.left + r.width / 2;
		var y = r.top + r.height / 2;
		// La classe limita lo stile della transizione a questo cambio (non alle pagine).
		root.classList.add('tema-in-cambio');
		// applica il tema della scelta corrente: due clic rapidi finiscono sull'ultimo
		var vt = document.startViewTransition(function () { applica(corrente); });
		inCorso = vt;
		vt.ready.then(function () {
			// clip-path: il tema nuovo si allarga come una macchia dal centro dell'icona
			root.animate(
				{ clipPath: ['circle(0px at ' + x + 'px ' + y + 'px)', 'circle(' + raggio(x, y) + 'px at ' + x + 'px ' + y + 'px)'] },
				{ duration: 550, easing: 'cubic-bezier(.2,.7,.3,1)', pseudoElement: '::view-transition-new(root)' }
			);
		}, function () { /* transizione saltata: il tema è già applicato */ });
		vt.finished.then(fine, fine);
		function fine() {
			if (inCorso === vt) root.classList.remove('tema-in-cambio');
		}
	}

	// Indietro del browser: la pagina torna da bfcache (e.persisted) o con l'HTML
	// della cache HTTP (le pagine non hanno Cache-Control): in entrambi i casi
	// data-tema è quello di allora, ma il tema può essere cambiato altrove. Si
	// rilegge il cookie e si applica senza animazione (subito e a ogni pageshow;
	// se coincide non cambia nulla).
	function temaDalCookie() {
		var v = '';
		document.cookie.split(/;\s*/).forEach(function (c) {
			if (c.indexOf('cruscotto_tema=') === 0) v = c.slice('cruscotto_tema='.length);
		});
		return ['auto', 'chiaro', 'scuro'].indexOf(v) >= 0 ? v : 'auto';
	}
	function riallinea(e) {
		if (e && e.persisted) {
			root.classList.remove('tema-in-cambio');
			inCorso = null;
		}
		var tema = temaDalCookie();
		if (tema === corrente && root.dataset.tema === tema) return;
		corrente = tema;
		aggiornaSelettore(tema);
		applica(tema);
	}
	riallinea();
	window.addEventListener('pageshow', riallinea);

	buttons.forEach(function (b, i) {
		b.addEventListener('click', function () { scegli(scelte[i], b); });
		b.addEventListener('keydown', function (e) {
			var n = buttons.length;
			var vai = -1;
			switch (e.key) {
				case 'ArrowRight': case 'ArrowDown': vai = (i + 1) % n; break;
				case 'ArrowLeft': case 'ArrowUp': vai = (i - 1 + n) % n; break;
				case 'Home': vai = 0; break;
				case 'End': vai = n - 1; break;
				default: return;
			}
			e.preventDefault();
			buttons[vai].focus();
			scegli(scelte[vai], buttons[vai]);
		});
	});
})();
