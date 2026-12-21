// Movimento condiviso della plancia (window.CPMotion), caricato in testa senza
// defer: pagereveal va registrato prima del primo render e CPMotion esiste già
// quando partono gli altri script (defer). Qui body non esiste ancora: si usa
// solo negli handler e in wireAll (DOMContentLoaded). Le classi di stato e i
// keyframes stanno in motion.css.
//   openDialog(dlg, origin?)   finestra modale che cresce dal punto del clic
//   closeDialog(dlg, value?)   uscita animata, poi close(value)
//   rubberBand(el)             elastico ai limiti dello scorrimento interno
//   slide(el, "next"|"prev")   scorrimento nella direzione (carosello, calendario)
//   armConfirm(btn, { question, warning?, onConfirm })  conferma a due clic
//   toast(text, { kind: "error"|"info", sticky?, onClose?(why) })  messaggi in pila;
//                              why: "close" (×), "timeout", "evicted" (scalzato dalla pila)
//   leave(el, done?) / stay(el)  uscita breve prima di hidden (tendina, popup)
//   earnBadge(btn)             spilla presa dal vivo: pop se mai vista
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

	// ── Input in uso, per l'overscroll di motion.css ─────
	// html.cp-touch = dito o penna: overscroll nativo della pagina (trascina giù
	// per ricaricare, rimbalzo iOS) e contenitori interni che non passano il
	// tiro alla pagina. Senza: rotella o trackpad, elastico di pagina. Si sceglie
	// per input, non per media query: anche i portatili touch. Ascolti passivi;
	// toggle/remove sullo stato già presente non toccano il DOM.
	if (window.matchMedia("(pointer: coarse)").matches) root.classList.add("cp-touch");
	document.addEventListener("pointerdown", (e) => {
		root.classList.toggle("cp-touch", e.pointerType !== "mouse");
	}, { capture: true, passive: true });
	window.addEventListener("wheel", () => root.classList.remove("cp-touch"), { capture: true, passive: true });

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

	// ── Uscite brevi di elementi con hidden ──────────────
	// leave: classe is-leaving (animazione in motion.css), poi hidden e done().
	// stay: annulla un'uscita in corso (elemento riaperto). Riduci movimento:
	// nascosto subito.
	function stay(el) {
		if (!el || !el._cpLeaving) return;
		el._cpLeaving();
		el._cpLeaving = null;
		el.classList.remove("is-leaving");
	}
	function leave(el, done) {
		if (!el || el._cpLeaving) return;
		const end = () => {
			el._cpLeaving = null;
			el.classList.remove("is-leaving");
			el.hidden = true;
			if (typeof done === "function") done();
		};
		if (el.hidden || reduced()) { end(); return; }
		el.classList.add("is-leaving");
		el._cpLeaving = afterAnimation(el, 400, end);
	}

	// ── Elastico ai limiti dello scorrimento ─────────────
	// Spostamento nella variabile --rb (classi rb-active mentre si tira,
	// rb-release durante il ritorno a molla). Contenitori interni: al massimo
	// 12px. Pagina ({ page: true }, come use-rubber-band del backoffice): solo
	// rotella e trackpad (al touch il comportamento nativo: trascina giù per
	// ricaricare, rimbalzo di iOS); la resistenza è sulla altezza della
	// finestra e si spostano i figli di body, mai dialog e popover (top layer).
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
		let raw = 0, touchY = null, wheelTimer = 0, releaseTimer = 0;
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
			// Firefox: deltaMode 1 = righe, 2 = pagine; qui servono pixel.
			const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * window.innerHeight : e.deltaY;
			const down = dy > 0;
			if (!(down ? atBottom() : dy < 0 && atTop()) || pageCanScroll(down)) {
				if (raw !== 0) release();
				return;
			}
			// Solo al bordo: risalire gli antenati a ogni scatto costa.
			if (page && pageBlocked(e.target)) return;
			raw -= dy * RB_WHEEL_SCALE;
			apply();
			clearTimeout(wheelTimer);
			wheelTimer = setTimeout(release, RB_WHEEL_IDLE_MS);
		}, { passive: true });
		if (page) return; // pagina: al touch il comportamento nativo
		ev.addEventListener("touchstart", (e) => {
			touchY = e.touches[0] ? e.touches[0].clientY : null;
		}, { passive: true });
		ev.addEventListener("touchmove", (e) => {
			if (reduced() || touchY === null || !scrollable() || !e.touches[0]) return;
			const y = e.touches[0].clientY;
			const dy = y - touchY;
			if ((dy > 0 && atTop()) || (dy < 0 && atBottom())) {
				if (pageCanScroll(dy < 0)) {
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
		const end = () => { touchY = null; release(); };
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

	// ── Conferma a due clic ──────────────────────────────
	// Si chiama a ogni clic del bottone: il primo arma (bolla sopra il bottone,
	// che resta com'è: gli altri non si spostano), il secondo conferma solo dopo
	// --arm-delay (un doppio clic non conferma) ed entro --arm-timeout. Esc, clic
	// altrove, perdita del focus o scadenza disarmano. Con riduci movimento
	// pausa e scadenza restano (sono una sicurezza, non decorazione).
	function cssMs(name, fallback) {
		const v = getComputedStyle(root).getPropertyValue(name).trim();
		const m = /^(\d*\.?\d+)(ms|s)$/.exec(v);
		return m ? parseFloat(m[1]) * (m[2] === "s" ? 1000 : 1) : fallback;
	}
	let arm = null; // una sola conferma armata alla volta
	let armSeq = 0;
	function disarm() {
		if (!arm) return;
		const a = arm;
		arm = null;
		clearTimeout(a.timer);
		window.removeEventListener("keydown", a.onKey, true);
		document.removeEventListener("pointerdown", a.onDown, true);
		window.removeEventListener("scroll", a.place, true);
		window.removeEventListener("resize", a.place);
		a.btn.removeEventListener("blur", a.onBlur);
		a.btn.removeEventListener("pointerenter", a.onEnter);
		a.btn.removeEventListener("pointerleave", a.onLeave);
		a.btn.removeEventListener("focus", a.onFocus);
		a.btn.classList.remove("cp-armed");
		if (a.prevDescribed === null) a.btn.removeAttribute("aria-describedby"); else a.btn.setAttribute("aria-describedby", a.prevDescribed);
		a.bubble.remove();
	}
	function armConfirm(btn, opts) {
		if (!btn || !opts || typeof opts.onConfirm !== "function") return;
		if (arm && arm.btn === btn) {
			// Secondo clic: vale solo a pausa finita.
			if (performance.now() - arm.at < arm.delay) return;
			const go = opts.onConfirm;
			disarm();
			go();
			return;
		}
		disarm();
		const delay = cssMs("--arm-delay", 600);
		const timeout = cssMs("--arm-timeout", 5000);
		const bubble = document.createElement("div");
		bubble.className = "cp-arm-bubble";
		bubble.id = "cp-arm-" + (++armSeq);
		bubble.setAttribute("role", "alert");
		bubble.setAttribute("aria-live", "assertive");
		bubble.style.setProperty("--arm-timeout", timeout + "ms");
		const q = document.createElement("p");
		q.className = "cp-arm-q";
		q.textContent = opts.question || "";
		bubble.append(q);
		if (opts.warning) {
			const w = document.createElement("p");
			w.className = "cp-arm-w";
			w.textContent = opts.warning;
			bubble.append(w);
		}
		const hint = document.createElement("p");
		hint.className = "cp-arm-hint";
		hint.textContent = "Premi di nuovo per confermare. Esc annulla.";
		bubble.append(hint);
		const bar = document.createElement("span");
		bar.className = "cp-arm-bar";
		bar.setAttribute("aria-hidden", "true");
		bubble.append(bar);
		// Dentro la finestra modale aperta (il resto della pagina è inerte e sopra
		// il top layer non si sta), altrimenti nel body (fuori dall'elastico: .cp-arm-bubble).
		const dl = document.querySelectorAll("dialog[open]");
		(dl.length ? dl[dl.length - 1] : document.body).append(bubble);

		const a = {
			btn, bubble, delay, at: performance.now(), timer: 0, due: 0, left: timeout,
			held: false, prevDescribed: btn.getAttribute("aria-describedby"),
		};
		const ready = () => performance.now() - a.at >= delay;
		const place = () => {
			const m = 8, gap = 8;
			const r = btn.getBoundingClientRect();
			const w = bubble.offsetWidth, h = bubble.offsetHeight;
			const vw = root.clientWidth, vh = root.clientHeight;
			const left = Math.max(m, Math.min(r.left + r.width / 2 - w / 2, vw - w - m));
			let top = r.top - gap - h;
			if (top < m) top = Math.min(r.bottom + gap, vh - h - m);
			bubble.style.left = Math.round(left) + "px";
			bubble.style.top = Math.round(Math.max(m, top)) + "px";
		};
		a.place = place;
		// La scadenza parte a pausa finita; con puntatore o tastiera sul bottone
		// si ferma e riprende dal residuo (WCAG 2.2.1).
		const run = () => {
			clearTimeout(a.timer);
			a.due = performance.now() + a.left;
			a.timer = setTimeout(disarm, a.left);
		};
		const hold = (on) => {
			if (!ready() || a.held === on) return;
			a.held = on;
			bubble.classList.toggle("is-paused", on);
			if (on) { clearTimeout(a.timer); a.left = Math.max(0, a.due - performance.now()); } else run();
		};
		a.onEnter = () => { a.pointer = true; hold(true); };
		a.onLeave = () => { a.pointer = false; hold(!!a.kbd); };
		a.onFocus = () => { a.kbd = btn.matches(":focus-visible"); hold(a.kbd || !!a.pointer); };
		a.onBlur = () => disarm();
		a.onKey = (e) => {
			if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); disarm(); return; }
			// Invio o Spazio tenuti: ogni ripetizione è un clic e confermerebbe dopo la pausa.
			if ((e.key === "Enter" || e.key === " ") && e.repeat && e.target === btn) e.preventDefault();
		};
		a.onDown = (e) => { if (!btn.contains(e.target)) disarm(); };
		window.addEventListener("keydown", a.onKey, true);
		document.addEventListener("pointerdown", a.onDown, true);
		window.addEventListener("scroll", place, true);
		window.addEventListener("resize", place);
		btn.addEventListener("blur", a.onBlur);
		btn.addEventListener("pointerenter", a.onEnter);
		btn.addEventListener("pointerleave", a.onLeave);
		btn.addEventListener("focus", a.onFocus);
		btn.classList.add("cp-armed");
		btn.setAttribute("aria-describedby", bubble.id);
		arm = a;
		place();
		// Pausa anti doppio clic: poi la barra si svuota in --arm-timeout.
		bubble.classList.add("is-arming");
		a.timer = setTimeout(() => {
			if (arm !== a) return;
			bubble.classList.remove("is-arming");
			bubble.classList.add("is-ready");
			a.pointer = btn.matches(":hover");
			a.kbd = btn.matches(":focus-visible");
			run();
			if (a.pointer || a.kbd) hold(true);
		}, delay);
	}

	// ── Messaggi (toast) ─────────────────────────────────
	// Pila in basso a destra, al massimo 4, nel top layer (popover manuale:
	// sopra le finestre modali e fuori dall'elastico di pagina). Gli errori
	// restano fino alla ×; le info spariscono dopo ~5 s.
	const TOAST_MAX = 4;
	const TOAST_INFO_MS = 5000;
	let toastBox = null;
	function toastStack() {
		if (!toastBox) {
			toastBox = document.createElement("div");
			toastBox.className = "cp-toasts";
			toastBox.setAttribute("popover", "manual");
			document.body.append(toastBox);
		}
		return toastBox;
	}
	function toast(text, opts) {
		const o = opts || {};
		const kind = o.kind === "error" ? "error" : "info";
		const box = toastStack();
		const el = document.createElement("div");
		el.className = "cp-toast cp-toast-" + kind;
		if (kind === "error") el.setAttribute("role", "alert"); else el.setAttribute("role", "status");
		const msg = document.createElement("p");
		msg.className = "cp-toast-text";
		msg.textContent = text;
		const x = document.createElement("button");
		x.type = "button";
		x.className = "cp-toast-x";
		x.setAttribute("aria-label", "Chiudi il messaggio");
		x.textContent = "\u00d7";
		el.append(msg, x);
		let timer = 0, closed = false;
		const remove = (why) => {
			if (closed) return;
			closed = true;
			clearTimeout(timer);
			const done = () => {
				el.remove();
				if (!box.children.length && box.matches(":popover-open")) box.hidePopover();
				if (typeof o.onClose === "function") o.onClose(why);
			};
			if (reduced()) { done(); return; }
			el.classList.add("is-leaving");
			afterAnimation(el, 400, done);
		};
		x.addEventListener("click", () => remove("close"));
		el._cpRemove = remove;
		while (box.children.length >= TOAST_MAX) {
			const old = box.firstElementChild;
			old._cpRemove("evicted");
			if (box.firstElementChild === old) old.remove(); // in uscita: via subito
		}
		// Con una finestra modale aperta il resto della pagina è inerte: la pila
		// va dentro la finestra (resta nel top layer, la × funziona). Senza, nel body.
		const dlgs = document.querySelectorAll("dialog[open]");
		const host = dlgs.length ? dlgs[dlgs.length - 1] : document.body;
		if (box.parentElement !== host || (host !== document.body && box.matches(":popover-open"))) {
			// Già visti: non ripetono l'entrata quando la pila si ripresenta.
			box.querySelectorAll(".cp-toast").forEach((t) => t.classList.add("seen"));
			if (box.matches(":popover-open")) box.hidePopover();
			host.append(box);
			if (host !== document.body && !host._cpToastHome) {
				// La finestra si chiude: la pila torna nel body con i messaggi
				// rimasti (gli errori restano finché chiusi).
				host._cpToastHome = true;
				const home = () => {
					host._cpToastHome = false;
					if (box.parentElement !== host) return;
					box.querySelectorAll(".cp-toast").forEach((t) => t.classList.add("seen"));
					if (box.matches(":popover-open")) box.hidePopover();
					document.body.append(box);
					if (box.children.length) box.showPopover();
				};
				host.addEventListener("close", home, { once: true });
			}
		}
		box.append(el);
		if (!box.matches(":popover-open")) box.showPopover();
		if (kind === "info" && !o.sticky) timer = setTimeout(() => remove("timeout"), TOAST_INFO_MS);
		return { close: () => remove("close") };
	}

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

	// ── Spille: pop a molla la prima volta che compaiono prese ──
	// Chiavi già viste in localStorage. Primo accesso (nessun elenco): quelle
	// già prese si segnano viste senza pop. Senza localStorage niente pop (si
	// ripeterebbe a ogni visita). Con riduci movimento la classe resta e il CSS
	// spegne l'animazione.
	const BADGE_KEY = "cruscotto:badge-visti";
	function loadSeen() {
		let v;
		try { v = localStorage.getItem(BADGE_KEY); } catch (_) { return undefined; }
		if (v === null) return null;
		try { const a = JSON.parse(v); return Array.isArray(a) ? new Set(a.map(String)) : null; } catch (_) { return null; }
	}
	function popBadge(b) {
		b.classList.remove("just-earned");
		void b.offsetWidth; // riparte anche se già in corso
		b.classList.add("just-earned");
		afterAnimation(b, 600, () => b.classList.remove("just-earned"));
	}
	function wireBadges(scope) {
		const all = scope.querySelectorAll ? scope.querySelectorAll(".badge[data-badge]") : [];
		if (!all.length) return; // pagina senza spille: l'elenco non si inizia qui
		let seen = loadSeen();
		if (seen === undefined) return;
		const first = seen === null;
		if (first) seen = new Set();
		let changed = first;
		all.forEach((b) => {
			if (!b.classList.contains("earned") || seen.has(b.dataset.badge)) return;
			seen.add(b.dataset.badge);
			changed = true;
			if (!first) popBadge(b);
		});
		if (changed) { try { localStorage.setItem(BADGE_KEY, JSON.stringify([...seen])); } catch (_) { /* niente memoria */ } }
	}
	function earnBadge(b) {
		if (!b) return;
		b.classList.add("earned");
		wireBadges(document);
	}
	// Il widget del mese arriva anche fuori banda (hx-swap-oob): tutta la pagina.
	document.addEventListener("htmx:afterSettle", () => wireBadges(document));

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

	window.CPMotion = { openDialog, closeDialog, rubberBand, slide, armConfirm, toast, leave, stay, earnBadge };

	const wireAll = () => { wireRubber(document); rubberBand(document.body, { page: true }); wireBadges(document); };
	if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wireAll);
	else wireAll();
})();
