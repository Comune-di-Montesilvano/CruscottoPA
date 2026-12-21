// Movimento condiviso della plancia (window.CPMotion), caricato prima degli
// altri script. Le classi di stato e i keyframes stanno in motion.css.
//   openDialog(dlg, origin?)   finestra modale che cresce dal punto del clic
//   closeDialog(dlg, value?)   uscita animata, poi close(value)
//   rubberBand(el)             elastico ai limiti dello scorrimento interno
//   slide(el, "next"|"prev")   scorrimento nella direzione (carosello, calendario)
// Transizioni tra le pagine: @view-transition in motion.css, direzione qui
// (pageswap/pagereveal). Con riduci movimento niente movimento, funzioni intatte.
(function () {
	"use strict";
	const root = document.documentElement;
	const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

	// ── Ultimo punto premuto (cattura: anche se un handler ferma l'evento) ──
	const POINTER_MAX_AGE_MS = 1000;
	let lastPointer = null;
	document.addEventListener("pointerdown", (e) => {
		lastPointer = { x: e.clientX, y: e.clientY, at: Date.now() };
	}, true);

	function centerOf(el) {
		const r = el.getBoundingClientRect();
		return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
	}
	// Origine: punto o elemento passato; altrimenti l'ultimo clic recente,
	// l'elemento attivo (apertura da tastiera), il centro della finestra.
	function originPoint(origin, dlg) {
		if (origin && typeof origin.x === "number" && typeof origin.y === "number") return origin;
		if (origin instanceof Element && origin.isConnected) return centerOf(origin);
		if (lastPointer && Date.now() - lastPointer.at <= POINTER_MAX_AGE_MS) return lastPointer;
		const a = document.activeElement;
		if (a instanceof Element && a !== document.body && a !== root && a.isConnected && !dlg.contains(a)) return centerOf(a);
		return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
	}

	// Fine di un'animazione CSS della classe, con riserva a tempo (animazione
	// assente, scheda in background, durata ridotta a ~0). Gli animationend dei
	// pseudo-elementi (::backdrop, 220 ms) non contano: la molla dura 320 ms.
	// Restituisce una funzione che annulla l'attesa.
	function afterAnimation(el, ms, fn) {
		let done = false;
		const finish = () => {
			if (done) return;
			done = true;
			el.removeEventListener("animationend", onEnd);
			clearTimeout(timer);
			fn();
		};
		const onEnd = (e) => { if (e.target === el && !e.pseudoElement) finish(); };
		el.addEventListener("animationend", onEnd);
		const timer = setTimeout(finish, ms);
		return () => {
			done = true;
			el.removeEventListener("animationend", onEnd);
			clearTimeout(timer);
		};
	}

	// ── Finestre ─────────────────────────────────────────
	function wire(dlg) {
		if (dlg._cpMotion) return;
		dlg._cpMotion = true;
		// Esc: stessa uscita animata. Chi chiama preventDefault prima (urgente:
		// si chiude solo con «Ho letto») tiene la finestra aperta.
		dlg.addEventListener("cancel", (e) => {
			// Non annullabile (Esc senza attivazione dell'utente): Chrome chiude
			// subito da sé, niente uscita animata.
			if (e.defaultPrevented || !e.cancelable) return;
			e.preventDefault();
			closeDialog(dlg);
		});
	}

	function openDialog(dlg, origin) {
		if (!dlg) return;
		if (dlg.open) {
			// Riaperta mentre esce: resta aperta, l'uscita si annulla.
			if (dlg._cpClosing) {
				if (dlg._cpCancelClose) dlg._cpCancelClose();
				dlg._cpCancelClose = null;
				dlg._cpClosing = false;
				dlg.classList.remove("is-leaving");
			}
			return;
		}
		wire(dlg);
		const p = originPoint(origin, dlg);
		// Chiusura animata rimasta a metà (o timer residuo): non deve chiudere
		// la finestra appena riaperta.
		if (dlg._cpCancelClose) dlg._cpCancelClose();
		dlg._cpCancelClose = null;
		dlg.classList.remove("is-leaving");
		dlg._cpClosing = false;
		dlg.showModal();
		// Riquadro prima della scala iniziale: l'origine è relativa al dialog.
		const r = dlg.getBoundingClientRect();
		dlg.style.transformOrigin = `${Math.round(p.x - r.left)}px ${Math.round(p.y - r.top)}px`;
		if (reduced()) return;
		dlg.classList.add("is-entering");
		afterAnimation(dlg, 600, () => dlg.classList.remove("is-entering"));
	}

	function closeDialog(dlg, returnValue) {
		if (!dlg || !dlg.open || dlg._cpClosing) return;
		const close = () => {
			dlg._cpCancelClose = null;
			dlg._cpClosing = false;
			dlg.classList.remove("is-leaving");
			if (!dlg.open) return;
			if (returnValue === undefined) dlg.close(); else dlg.close(returnValue);
		};
		dlg.classList.remove("is-entering");
		if (reduced()) { close(); return; }
		dlg._cpClosing = true;
		dlg.classList.add("is-leaving");
		dlg._cpCancelClose = afterAnimation(dlg, 400, close);
	}

	// <form method="dialog"> (es. «Ho letto» dell'urgente): stessa uscita,
	// returnValue = valore del bottone come nella chiusura nativa.
	document.addEventListener("submit", (e) => {
		if (e.defaultPrevented) return;
		const form = e.target;
		const method = (e.submitter && e.submitter.getAttribute("formmethod")) || form.getAttribute("method");
		if (!method || method.toLowerCase() !== "dialog") return;
		const dlg = form.closest("dialog");
		if (!dlg || !dlg.open) return;
		e.preventDefault();
		closeDialog(dlg, e.submitter && e.submitter.hasAttribute("value") ? e.submitter.value : undefined);
	});

	// ── Elastico ai limiti dello scorrimento ─────────────
	// Spostamento nella variabile --rb (classi rb-active mentre si tira,
	// rb-release durante il ritorno a molla). Contenitori interni: al massimo
	// 12px. Pagina ({ page: true }, come use-rubber-band del backoffice): la
	// resistenza è sulla altezza della finestra e si spostano i figli di body,
	// mai dialog e popover (top layer).
	const RB_MAX_PX = 12;
	const RB_RELEASE_MS = 480;
	const RB_WHEEL_IDLE_MS = 140;
	const RB_WHEEL_SCALE = 0.5;
	// Resistenza elastica classica: cresce con la distanza ma resta < dimension.
	function resist(distance, dimension) {
		if (distance === 0 || dimension <= 0) return 0;
		const d = Math.abs(distance);
		return Math.sign(distance) * (1 - 1 / ((d * 0.55) / dimension + 1)) * dimension;
	}
	// Pagina: niente rimbalzo con una finestra, un popover o la tendina aperti,
	// in personalizza, o se la rotella è su un contenitore interno scorrevole
	// (ha il suo elastico, o scorre da sé).
	function pageBlocked(target) {
		if (document.querySelector("dialog[open], .pop:popover-open, .search-results:not([hidden]), .tile.open") || document.body.classList.contains("personalizza")) return true;
		for (let n = target instanceof Element ? target : null; n && n !== document.body; n = n.parentElement) {
			const oy = getComputedStyle(n).overflowY;
			if ((oy === "auto" || oy === "scroll") && n.scrollHeight > n.clientHeight + 1) return true;
		}
		return false;
	}
	function rubberBand(el, opts) {
		if (!el || el._cpRubber) return;
		el._cpRubber = true;
		const page = !!(opts && opts.page);
		const active = page ? "rb-page-active" : "rb-active";
		const releasing = page ? "rb-page-release" : "rb-release";
		let raw = 0, touchY = null, touchTarget = null, touchBlocked = null, wheelTimer = 0, releaseTimer = 0;
		const scroller = () => (page ? document.scrollingElement || root : el);
		const scrollable = () => page || el.scrollHeight > el.clientHeight + 1;
		const atTop = () => scroller().scrollTop <= 0;
		const atBottom = () => { const s = scroller(); return s.scrollTop + s.clientHeight >= s.scrollHeight - 1; };
		// Contenitore interno al bordo: lo scorrimento passa alla pagina, se può
		// ancora scorrere (non dentro una finestra modale): lì niente elastico.
		const pageCanScroll = (down) => {
			if (page || el.closest("dialog[open]")) return false;
			const se = document.scrollingElement || root;
			return down ? se.scrollTop + se.clientHeight < se.scrollHeight - 1 : se.scrollTop > 0;
		};
		const dimension = () => (page ? window.innerHeight : RB_MAX_PX);
		const apply = () => {
			clearTimeout(releaseTimer);
			el.classList.remove(releasing);
			el.classList.add(active);
			el.style.setProperty("--rb", `${resist(raw, dimension()).toFixed(1)}px`);
		};
		const release = () => {
			if (raw === 0) return;
			raw = 0;
			el.classList.remove(active);
			el.classList.add(releasing);
			el.style.setProperty("--rb", "0px");
			releaseTimer = setTimeout(() => el.classList.remove(releasing), RB_RELEASE_MS);
		};
		const ev = page ? window : el;
		ev.addEventListener("wheel", (e) => {
			if (reduced() || e.ctrlKey || !scrollable()) return;
			const down = e.deltaY > 0;
			if (!(down ? atBottom() : e.deltaY < 0 && atTop()) || pageCanScroll(down)) {
				if (raw !== 0) release();
				return;
			}
			// Solo al bordo: risalire gli antenati a ogni scatto costa.
			if (page && pageBlocked(e.target)) return;
			raw -= e.deltaY * RB_WHEEL_SCALE;
			apply();
			clearTimeout(wheelTimer);
			wheelTimer = setTimeout(release, RB_WHEEL_IDLE_MS);
		}, { passive: true });
		ev.addEventListener("touchstart", (e) => {
			touchY = e.touches[0] ? e.touches[0].clientY : null;
			touchTarget = e.target;
			touchBlocked = null;
		}, { passive: true });
		ev.addEventListener("touchmove", (e) => {
			if (reduced() || touchY === null || !scrollable() || !e.touches[0]) return;
			const y = e.touches[0].clientY;
			const dy = y - touchY;
			if ((dy > 0 && atTop()) || (dy < 0 && atBottom())) {
				if (page) {
					if (touchBlocked === null) touchBlocked = pageBlocked(touchTarget);
					if (touchBlocked) return;
				} else if (pageCanScroll(dy < 0)) {
					touchY = y;
					if (raw !== 0) release();
					return;
				}
				raw = dy;
				apply();
			} else {
				touchY = y; // lo scorrimento normale riparte da qui
				if (raw !== 0) release();
			}
		}, { passive: true });
		const end = () => { touchY = null; touchTarget = null; release(); };
		ev.addEventListener("touchend", end);
		ev.addEventListener("touchcancel", end);
	}
	// Elenco messaggi della chat, tendina della ricerca, elenchi marcati.
	const RUBBER = ".chat-msgs-wrap, .search-results, [data-elastico]";
	function wireRubber(scope) {
		if (scope.matches && scope.matches(RUBBER)) rubberBand(scope);
		if (scope.querySelectorAll) scope.querySelectorAll(RUBBER).forEach(rubberBand);
	}
	document.addEventListener("htmx:afterSettle", (e) => wireRubber(e.detail.elt || document));

	// ── Scorrimento nella direzione ──────────────────────
	function slide(el, dir) {
		if (!el) return;
		el.classList.remove("cp-dir-next", "cp-dir-prev");
		if (reduced() || (dir !== "next" && dir !== "prev")) return;
		void el.offsetWidth; // riparte anche con la stessa direzione
		const cls = `cp-dir-${dir}`;
		el.classList.add(cls);
		afterAnimation(el, 600, () => el.classList.remove(cls));
	}

	// ── Transizioni tra le pagine: direzione ─────────────
	// Indietro = Indietro del browser verso una voce precedente, oppure arrivo
	// sulla plancia; senza Navigation API direzione avanti.
	function direction(act) {
		if (!act || !act.entry) return "avanti";
		if (act.navigationType === "traverse" && act.from && act.from.index >= 0 && act.entry.index < act.from.index) return "indietro";
		try { if (new URL(act.entry.url).pathname === "/") return "indietro"; } catch (_) { /* URL non leggibile */ }
		return "avanti";
	}
	function track(vt) {
		const clear = () => { delete root.dataset.dir; };
		vt.finished.then(clear, clear);
		if (vt.ready) vt.ready.catch(() => {});
		if (vt.updateCallbackDone) vt.updateCallbackDone.catch(() => {});
	}
	window.addEventListener("pageswap", (e) => {
		if (!e.viewTransition) return;
		// Durante il cambio tema (inchiostro di tema.js) niente transizione di pagina.
		if (reduced() || root.classList.contains("tema-in-cambio")) { e.viewTransition.skipTransition(); return; }
		root.dataset.dir = direction(e.activation);
		track(e.viewTransition);
	});
	window.addEventListener("pagereveal", (e) => {
		if (!e.viewTransition) return;
		if (reduced() || root.classList.contains("tema-in-cambio")) { e.viewTransition.skipTransition(); return; }
		root.dataset.dir = direction(window.navigation && navigation.activation);
		track(e.viewTransition);
	});
	window.addEventListener("pageshow", (e) => { if (e.persisted) delete root.dataset.dir; });

	window.CPMotion = { openDialog, closeDialog, rubberBand, slide };

	const wireAll = () => { wireRubber(document); rubberBand(document.body, { page: true }); };
	if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wireAll);
	else wireAll();
})();
