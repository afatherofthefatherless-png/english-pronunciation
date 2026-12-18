(function () {
  "use strict";

  var SUBGROUPS = ["Short vowels", "Long vowels", "Diphthongs", "Consonants — pairs", "Consonants — single sounds"];
  var state = { data: null, cards: [], group: "all", query: "", view: "browse", practiceIndex: 0, revealed: {} };

  var grid = document.getElementById("card-grid");
  var filtersEl = document.getElementById("filters");
  var searchEl = document.getElementById("search");
  var clearEl = document.getElementById("clear-search");
  var countEl = document.getElementById("result-count");
  var emptyEl = document.getElementById("empty");
  var browseBtn = document.getElementById("view-browse");
  var practiceBtn = document.getElementById("view-practice");
  var navEl = document.getElementById("practice-nav");
  var prevBtn = document.getElementById("prev-card");
  var nextBtn = document.getElementById("next-card");
  var posEl = document.getElementById("practice-pos");
  var speechMsg = document.getElementById("speech-msg");

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function loadData() {
    var embedded = window.PRONUNCIATION_CARDS && Array.isArray(window.PRONUNCIATION_CARDS.cards) ? window.PRONUNCIATION_CARDS : null;
    if (location.protocol === "file:" || typeof fetch !== "function") return Promise.resolve(embedded);
    return fetch("data/cards.json", { cache: "no-cache" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .catch(function () { return embedded; });
  }

  /* ---------- Speech ---------- */
  var synth = (typeof window.speechSynthesis !== "undefined" && window.speechSynthesis && typeof window.SpeechSynthesisUtterance === "function") ? window.speechSynthesis : null;
  var voices = [];
  var speakingBtn = null;
  var speakToken = 0;

  function refreshVoices() {
    if (!synth) return;
    try { voices = synth.getVoices() || []; } catch (e) { voices = []; }
  }
  if (synth) {
    refreshVoices();
    if (typeof synth.addEventListener === "function") synth.addEventListener("voiceschanged", refreshVoices);
    else synth.onvoiceschanged = refreshVoices;
  }

  function pickGBVoice() {
    refreshVoices();
    var gb = voices.filter(function (v) { return v.lang && v.lang.replace("_", "-").toLowerCase().indexOf("en-gb") === 0; });
    if (!gb.length) return null;
    var local = gb.filter(function (v) { try { return v.localService; } catch (e) { return false; } });
    return (local[0] || gb[0]);
  }

  function setSpeaking(btn, on) {
    if (!btn) return;
    btn.classList.toggle("speaking", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    var label = btn.querySelector(".hear-label");
    if (label) label.textContent = on ? "Playing" : "Hear it";
  }

  function showSpeechMsg(text) {
    speechMsg.textContent = text;
    speechMsg.hidden = !text;
  }

  function speechText(card) {
    return card.anchor + ". " + card.examples.join(", ") + ".";
  }

  /* Recorded UK English clips (en-GB-RyanNeural, -9%), one per card: audio/card-01.mp3 ... audio/card-44.mp3.
     Relative path, so it works over http(s) and from a file:// copy. */
  var currentAudio = null;
  var audioToken = 0;

  function clipPath(n) {
    n = Number(n);
    return "audio/card-" + (n < 10 ? "0" : "") + n + ".mp3";
  }

  function stopAudio() {
    audioToken++;
    if (!currentAudio) return;
    var a = currentAudio;
    currentAudio = null;
    a.onended = a.onerror = a.onpause = null;
    try { a.pause(); } catch (e) {}
    try { a.removeAttribute("src"); a.load(); } catch (e) {}
  }

  /* Fallback: the browser's own en-GB voice, used only when the recorded clip cannot load or play. */
  function speak(card, btn) {
    if (!synth) {
      showSpeechMsg("This browser cannot speak the words aloud. Read the anchor word and the everyday words on the card instead.");
      setSpeaking(btn, false);
      if (speakingBtn === btn) speakingBtn = null;
      return;
    }
    speakToken++;
    var token = speakToken;
    try { synth.cancel(); } catch (e) {}
    var u = new window.SpeechSynthesisUtterance(speechText(card));
    u.lang = "en-GB";
    var v = pickGBVoice();
    if (v) { try { u.voice = v; } catch (e) { /* lang en-GB still applies */ } }
    u.rate = 0.85;
    var done = function () {
      if (token !== speakToken) return;
      setSpeaking(btn, false);
      if (speakingBtn === btn) speakingBtn = null;
    };
    u.onend = done;
    u.onerror = function (ev) {
      done();
      if (ev && (ev.error === "canceled" || ev.error === "interrupted")) return;
      showSpeechMsg("The browser could not play the sound. Check the volume, or read the words on the card.");
    };
    speakingBtn = btn;
    setSpeaking(btn, true);
    synth.speak(u);
  }

  function playClip(card, btn) {
    /* Tapping the button that is playing stops it. */
    if (speakingBtn === btn) {
      stopSpeech();
      showSpeechMsg("");
      return;
    }
    /* Stop any other clip or fallback voice first, so two cards never talk over each other. */
    stopSpeech();
    showSpeechMsg("");
    if (typeof window.Audio !== "function") { speak(card, btn); return; }

    var token = ++audioToken;
    var a;
    try { a = new window.Audio(clipPath(card.number)); } catch (e) { speak(card, btn); return; }
    currentAudio = a;
    speakingBtn = btn;
    setSpeaking(btn, true);

    var fellBack = false;
    var fail = function () {
      if (token !== audioToken || fellBack) return;
      fellBack = true;
      stopAudio();
      speak(card, btn);
    };
    var finish = function () {
      if (token !== audioToken) return;
      currentAudio = null;
      setSpeaking(btn, false);
      if (speakingBtn === btn) speakingBtn = null;
    };
    a.onended = finish;
    a.onerror = fail;
    a.onpause = function () {
      /* Paused by something outside the page. */
      if (token !== audioToken || a.ended) return;
      finish();
    };

    var p;
    try { p = a.play(); } catch (e) { fail(); return; }
    if (p && typeof p.then === "function") {
      p.then(null, function () { fail(); });
    }
  }

  /* ---------- Rendering ---------- */
  var SPEAKER_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M3 9v6h4l5 5V4L7 9H3zm13.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/></svg>';

  function cardHTML(c) {
    var n = c.number;
    var ex = c.examples.map(function (w) { return '<span>' + esc(w) + '</span>'; }).join("");
    return '<article class="card" data-number="' + n + '" data-sub="' + esc(c.subgroup) + '" aria-labelledby="card-' + n + '-title">' +
      '<div class="card-head"><span class="card-no">Card ' + n + ' of 44</span><span class="card-sub">' + esc(c.subgroup) + '</span></div>' +
      '<div class="card-body">' +
        '<div class="card-left">' +
          '<p class="lbl">Sound symbol</p>' +
          '<p class="ipa-big" id="card-' + n + '-title" lang="en">' + esc(c.ipa) + '</p>' +
          '<p class="cue">' + esc(c.plainCue) + '</p>' +
          '<p class="lbl">Anchor word</p>' +
          '<p class="anchor">' + esc(c.anchor) + '</p>' +
          '<button type="button" class="btn hear" data-hear="' + n + '" aria-pressed="false" aria-label="Hear it: ' + esc(c.anchor) + ', ' + esc(c.examples.join(", ")) + '">' + SPEAKER_SVG + '<span class="hear-label">Hear it</span></button>' +
        '</div>' +
        '<div class="divider" aria-hidden="true"></div>' +
        '<div class="card-right-wrap">' +
        '<div class="card-right" id="card-' + n + '-details"' + (state.view === "practice" && !state.revealed[n] ? ' aria-hidden="true" inert' : '') + '>' +
          '<div class="block"><p class="lbl">Common spellings</p><p class="val spellings">' + esc(c.spellings) + '</p></div>' +
          '<div class="block"><p class="lbl">How to say it</p><p class="val howto">' + esc(c.howToSay) + '</p></div>' +
          '<div class="block"><p class="lbl">Everyday words</p><p class="val examples">' + ex + '</p></div>' +
          '<div class="block"><p class="lbl">King James Bible</p><p class="val kjb-phrase">“' + esc(c.kjbPhrase) + '”</p><p class="val kjb-ref">' + esc(c.kjbRef) + '</p></div>' +
          (state.view === "practice" ? '<button type="button" class="btn hide-btn" data-hide="' + n + '" aria-controls="card-' + n + '-details" aria-expanded="true">Hide details</button>' : '') +
        '</div>' +
        (state.view === "practice" ? '<div class="cover" aria-hidden="' + (state.revealed[n] ? "true" : "false") + '"><button type="button" class="btn show-btn" data-show="' + n + '" aria-controls="card-' + n + '-details" aria-expanded="' + (state.revealed[n] ? "true" : "false") + '"' + (state.revealed[n] ? ' tabindex="-1"' : '') + '>Show details</button></div>' : '') +
        '</div>' +
      '</div>' +
    '</article>';
  }

  function norm(s) { return String(s).toLowerCase().replace(/[“”"’']/g, "").trim(); }

  function matches(c, q) {
    if (!q) return true;
    var hay = [c.ipa, c.ipa.replace(/\//g, ""), c.plainCue, c.anchor, c.spellings, c.examples.join(" "), c.kjbPhrase, c.kjbRef, c.kjbWord, c.subgroup, "card " + c.number]
      .map(norm).join(" | ");
    return q.split(/\s+/).every(function (part) { return hay.indexOf(part) !== -1; });
  }

  function filtered() {
    var q = norm(state.query);
    return state.cards.filter(function (c) {
      return (state.group === "all" || c.subgroup === state.group) && matches(c, q);
    });
  }

  function renderFilters() {
    var html = '<button type="button" class="btn filter-btn" data-group="all" aria-pressed="' + (state.group === "all") + '">All 44</button>';
    SUBGROUPS.forEach(function (s) {
      var n = state.cards.filter(function (c) { return c.subgroup === s; }).length;
      html += '<button type="button" class="btn filter-btn" data-group="' + esc(s) + '" style="--acc:' + colourFor(s) + '" aria-pressed="' + (state.group === s) + '"><span class="dot" aria-hidden="true"></span>' + esc(s) + ' (' + n + ')</button>';
    });
    filtersEl.innerHTML = html;
  }
  function colourFor(s) {
    return { "Short vowels": "var(--short)", "Long vowels": "var(--long)", "Diphthongs": "var(--diph)", "Consonants — pairs": "var(--pairs)", "Consonants — single sounds": "var(--single)" }[s] || "var(--short)";
  }

  function render() {
    var list = filtered();
    var practice = state.view === "practice";
    grid.className = "card-grid " + (practice ? "practice" : "browse");
    browseBtn.setAttribute("aria-pressed", String(!practice));
    practiceBtn.setAttribute("aria-pressed", String(practice));
    navEl.hidden = !practice;

    if (practice && list.length) {
      if (state.practiceIndex >= list.length) state.practiceIndex = list.length - 1;
      if (state.practiceIndex < 0) state.practiceIndex = 0;
      var c = list[state.practiceIndex];
      grid.innerHTML = cardHTML(c);
      var art = grid.firstElementChild;
      if (state.revealed[c.number]) art.classList.add("revealed");
      posEl.textContent = (state.practiceIndex + 1) + " of " + list.length + " · Card " + c.number;
      prevBtn.disabled = state.practiceIndex === 0;
      nextBtn.disabled = state.practiceIndex === list.length - 1;
    } else {
      grid.innerHTML = list.map(cardHTML).join("");
      posEl.textContent = "";
      prevBtn.disabled = nextBtn.disabled = true;
    }
    emptyEl.hidden = list.length !== 0;

    var total = state.cards.length;
    var groupTxt = state.group === "all" ? "" : " in " + state.group;
    var qTxt = state.query.trim() ? ' for “' + state.query.trim() + '”' : "";
    countEl.textContent = list.length === total && !qTxt ? "Showing all " + total + " cards." : "Showing " + list.length + " of " + total + " cards" + groupTxt + qTxt + ".";

    Array.prototype.forEach.call(filtersEl.querySelectorAll(".filter-btn"), function (b) {
      b.setAttribute("aria-pressed", String(b.getAttribute("data-group") === state.group));
    });
  }

  function byNumber(n) { return state.cards.filter(function (c) { return c.number === Number(n); })[0]; }

  /* Practice: lift the cover off the right-hand details, or lay it back down, without rebuilding the card so the slide can play. */
  function setRevealed(n, on) {
    state.revealed[n] = on;
    var card = grid.querySelector('.card[data-number="' + n + '"]');
    if (!card) return;
    card.classList.toggle("revealed", on);
    var right = card.querySelector(".card-right");
    var cover = card.querySelector(".cover");
    var showBtn = card.querySelector(".show-btn");
    var hideBtn = card.querySelector(".hide-btn");
    if (on) { right.removeAttribute("aria-hidden"); right.removeAttribute("inert"); }
    else { right.setAttribute("aria-hidden", "true"); right.setAttribute("inert", ""); }
    if (cover) cover.setAttribute("aria-hidden", on ? "true" : "false");
    if (showBtn) { showBtn.setAttribute("aria-expanded", on ? "true" : "false"); if (on) showBtn.setAttribute("tabindex", "-1"); else showBtn.removeAttribute("tabindex"); }
    var focusEl = on ? hideBtn : showBtn;
    if (focusEl) focusEl.focus({ preventScroll: true });
  }

  function coverAll() { state.revealed = {}; }

  function stopSpeech() {
    stopAudio();
    if (synth) { speakToken++; try { synth.cancel(); } catch (e) {} }
    if (speakingBtn) { setSpeaking(speakingBtn, false); speakingBtn = null; }
  }

  grid.addEventListener("click", function (e) {
    var hear = e.target.closest("[data-hear]");
    if (hear) { var c = byNumber(hear.getAttribute("data-hear")); if (c) playClip(c, hear); return; }
    if (state.view !== "practice") return;
    var show = e.target.closest("[data-show]");
    var hide = e.target.closest("[data-hide]");
    if (show) setRevealed(show.getAttribute("data-show"), true);
    else if (hide) setRevealed(hide.getAttribute("data-hide"), false);
  });

  filtersEl.addEventListener("click", function (e) {
    var b = e.target.closest(".filter-btn");
    if (!b) return;
    stopSpeech();
    coverAll();
    state.group = b.getAttribute("data-group");
    state.practiceIndex = 0;
    render();
  });
  searchEl.addEventListener("input", function () { state.query = searchEl.value; state.practiceIndex = 0; coverAll(); render(); });
  clearEl.addEventListener("click", function () { searchEl.value = ""; state.query = ""; state.practiceIndex = 0; coverAll(); render(); searchEl.focus(); });

  function setView(v) {
    stopSpeech();
    state.view = v;
    state.practiceIndex = 0;
    coverAll();
    render();
  }
  browseBtn.addEventListener("click", function () { setView("browse"); });
  practiceBtn.addEventListener("click", function () { setView("practice"); });
  prevBtn.addEventListener("click", function () { stopSpeech(); coverAll(); state.practiceIndex--; render(); });
  nextBtn.addEventListener("click", function () { stopSpeech(); coverAll(); state.practiceIndex++; render(); });

  /* Jump links to steps open that step */
  document.addEventListener("click", function (e) {
    var a = e.target.closest('.step-links a[href^="#step-"]');
    if (!a) return;
    var d = document.querySelector(a.getAttribute("href"));
    if (d && d.tagName === "DETAILS") d.open = true;
  });

  loadData().then(function (data) {
    if (!data || !Array.isArray(data.cards)) {
      grid.innerHTML = '<p class="empty">The card data did not load. Reload the page.</p>';
      return;
    }
    state.data = data;
    state.cards = data.cards.slice().sort(function (a, b) { return a.number - b.number; });
    renderFilters();
    render();
    document.body.setAttribute("data-cards-ready", String(state.cards.length));
  });
})();
