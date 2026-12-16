(() => {
  'use strict';

  const STORAGE_SETTINGS = 'cvt_reader_settings_v1';
  const STORAGE_PROGRESS = 'cvt_reader_progress_v1';
  const STORAGE_BOOKMARKS = 'cvt_reader_bookmarks_v1';

  const THEME_COLORS = {
    light: '#faf8f5',
    sepia: '#f4ecd8',
    dim: '#22252a',
    dark: '#111111',
  };

  const FONT_STACKS = {
    lora: "'Lora', Georgia, 'Times New Roman', serif",
    newsreader: "'Newsreader', Georgia, serif",
    sans: "'Be Vietnam Pro', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  };

  const book = window.BOOK_DATA;
  if (!book || !Array.isArray(book.sections) || book.sections.length === 0) {
    document.body.innerHTML = '<p style="padding:2rem;text-align:center">Không tải được dữ liệu sách.</p>';
    return;
  }

  // Precompute word counts for reading-time & overall book progress
  const sectionWordCounts = book.sections.map((sec) =>
    sec.blocks.reduce((acc, b) => acc + (b.text ? b.text.split(/\s+/).length : 0), 0)
  );
  const totalBookWords = sectionWordCounts.reduce((a, b) => a + b, 0) || 1;
  const cumulativeWords = [];
  let running = 0;
  for (const w of sectionWordCounts) {
    cumulativeWords.push(running);
    running += w;
  }

  // State
  let settings = loadJSON(STORAGE_SETTINGS, {
    theme: 'sepia',
    mode: 'scroll', // 'scroll' | 'paginated'
    font: 'lora',
    fontSize: 18,
    leading: 1.75,
    align: 'justify',
  });

  let progress = loadJSON(STORAGE_PROGRESS, {
    sectionIdx: 0,
    ratio: 0,
    started: false,
  });

  let bookmarks = loadJSON(STORAGE_BOOKMARKS, []);
  let currentSectionIdx = Math.min(progress.sectionIdx || 0, book.sections.length - 1);
  let hudVisible = false;
  let currentPage = 0;
  let totalPages = 1;
  let columnStep = 0;

  // DOM refs
  const $ = (id) => document.getElementById(id);
  const coverView = $('cover-view');
  const readerView = $('reader-view');
  const readerStage = $('reader-stage');
  const chapterContent = $('chapter-content');
  const tapZones = $('tap-zones');
  const backdrop = $('backdrop');
  const tocDrawer = $('toc-drawer');
  const searchDrawer = $('search-drawer');
  const settingsSheet = $('settings-sheet');
  const toastEl = $('toast');

  const btnStart = $('btn-start-reading');
  const btnStartLabel = $('btn-start-label');
  const btnCoverToc = $('btn-cover-toc');
  const coverProgressWrap = $('cover-progress-wrap');
  const coverProgressChapter = $('cover-progress-chapter');
  const coverProgressPct = $('cover-progress-pct');
  const coverProgressFill = $('cover-progress-fill');

  const hudChapterTitle = $('hud-chapter-title');
  const runningChapterLabel = $('running-chapter-label');
  const runningTimeLeft = $('running-time-left');
  const runningPageInfo = $('running-page-info');
  const hudProgressLeft = $('hud-progress-left');
  const hudProgressRight = $('hud-progress-right');
  const progressSlider = $('progress-slider');

  const btnPrevChapter = $('btn-prev-chapter');
  const btnNextChapter = $('btn-next-chapter');
  const prevChapterName = $('prev-chapter-name');
  const nextChapterName = $('next-chapter-name');
  const btnBookmark = $('btn-bookmark');
  const iconBookmarkSvg = $('icon-bookmark-svg');
  const bookmarkCountEl = $('bookmark-count');

  // Utilities
  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJSON(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch {
      // ignore storage quota errors
    }
  }

  function stripDiacritics(str) {
    return (str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase();
  }

  function escapeHTML(str) {
    return (str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  let toastTimer = null;
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 1900);
  }

  // ================= SETTINGS APPLICATION =================
  function applySettings() {
    document.documentElement.setAttribute('data-theme', settings.theme);
    const metaTheme = $('meta-theme-color');
    if (metaTheme) metaTheme.setAttribute('content', THEME_COLORS[settings.theme] || '#f4ecd8');

    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--reader-font', FONT_STACKS[settings.font] || FONT_STACKS.lora);
    rootStyle.setProperty('--reader-size', `${settings.fontSize}px`);
    rootStyle.setProperty('--reader-leading', String(settings.leading));
    rootStyle.setProperty('--reader-align', settings.align);

    // Sync settings UI controls
    document.querySelectorAll('.theme-pill').forEach((el) => {
      el.classList.toggle('active', el.dataset.theme === settings.theme);
    });
    document.querySelectorAll('#mode-segmented .seg-btn').forEach((el) => {
      el.classList.toggle('active', el.dataset.mode === settings.mode);
    });
    document.querySelectorAll('#font-segmented .seg-btn').forEach((el) => {
      el.classList.toggle('active', el.dataset.font === settings.font);
    });
    document.querySelectorAll('#leading-segmented .seg-btn').forEach((el) => {
      el.classList.toggle('active', Number(el.dataset.leading) === Number(settings.leading));
    });
    document.querySelectorAll('#align-segmented .seg-btn').forEach((el) => {
      el.classList.toggle('active', el.dataset.align === settings.align);
    });

    $('font-size-slider').value = settings.fontSize;
    $('font-size-val').textContent = `${settings.fontSize}px`;

    // Mode switch
    const isPaginated = settings.mode === 'paginated';
    readerView.classList.toggle('paginated-mode', isPaginated);
    tapZones.classList.toggle('hidden', !isPaginated);

    saveJSON(STORAGE_SETTINGS, settings);

    if (!readerView.classList.contains('hidden')) {
      if (isPaginated) {
        requestAnimationFrame(() => layoutPaginated(progress.ratio || 0));
      } else {
        chapterContent.style.columnWidth = '';
        chapterContent.style.transform = '';
        updateProgressUI();
      }
    }
  }

  // ================= COVER VIEW =================
  function renderCover() {
    if (progress.started) {
      const sec = book.sections[currentSectionIdx];
      const overallPct = computeOverallPct(currentSectionIdx, progress.ratio || 0);
      btnStartLabel.textContent = 'Đọc tiếp';
      coverProgressWrap.classList.remove('hidden');
      coverProgressChapter.textContent = sec.label === sec.title ? sec.title : `${sec.label}: ${sec.title}`;
      coverProgressPct.textContent = `${overallPct}%`;
      coverProgressFill.style.width = `${overallPct}%`;
    } else {
      btnStartLabel.textContent = 'Bắt đầu đọc';
      coverProgressWrap.classList.add('hidden');
    }

    const quotesEl = $('cover-quotes');
    quotesEl.innerHTML = '';
    (book.backCoverQuotes || []).forEach((q) => {
      const bq = document.createElement('blockquote');
      bq.className = 'cover-quote';
      bq.innerHTML = `“${escapeHTML(q.text)}”<cite>— ${escapeHTML(q.author)}</cite>`;
      quotesEl.appendChild(bq);
    });

    const aboutEl = $('cover-about-body');
    aboutEl.innerHTML = '';
    (book.inspiration || []).forEach((p) => {
      const el = document.createElement('p');
      el.textContent = p;
      aboutEl.appendChild(el);
    });
    if (book.authorBio && book.authorBio.length) {
      const h = document.createElement('p');
      h.innerHTML = '<strong>Về tác giả Nguyễn Thành Nam (sinh năm 1961):</strong>';
      aboutEl.appendChild(h);
      book.authorBio.forEach((p) => {
        const el = document.createElement('p');
        el.textContent = p;
        aboutEl.appendChild(el);
      });
    }
  }

  function showCover(pushHash = true) {
    closeAllOverlays();
    readerView.classList.add('hidden');
    coverView.classList.remove('hidden');
    renderCover();
    document.title = `${book.title} — ${book.author}`;
    if (pushHash && window.location.hash) {
      history.pushState({ view: 'cover' }, '', window.location.pathname + window.location.search);
    }
    window.scrollTo(0, 0);
  }

  function openReader(sectionIdx, ratio = 0, highlightBlockIdx = null, pushHash = true) {
    coverView.classList.add('hidden');
    readerView.classList.remove('hidden');
    setHUD(false);
    loadSection(sectionIdx, ratio, highlightBlockIdx, pushHash);
  }

  const SUPER_TO_NUM = { '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9' };

  function jumpToElement(el) {
    if (!el) return;
    if (settings.mode === 'paginated') {
      const blk = el.closest('[data-block-idx]');
      if (blk) jumpToBlockPaginated(Number(blk.dataset.blockIdx));
    } else {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    el.classList.remove('fn-flash');
    void el.offsetWidth;
    el.classList.add('fn-flash');
  }

  // ================= SECTION RENDERING =================
  function loadSection(idx, ratio = 0, highlightBlockIdx = null, pushHash = true) {
    currentSectionIdx = Math.max(0, Math.min(idx, book.sections.length - 1));
    const sec = book.sections[currentSectionIdx];
    const shortTitleForDoc = formatSecShort(sec);
    document.title = `${shortTitleForDoc} — ${book.title}`;
    if (pushHash && window.location.hash !== `#${sec.id}`) {
      history.pushState({ sectionId: sec.id }, '', `#${sec.id}`);
    }

    const fnBlock = sec.blocks.find((x) => x.type === 'footnotes');
    const totalFootnotes = fnBlock && fnBlock.items ? fnBlock.items.length : 0;
    let fnRefCounter = 0;

    function linkifyFootnotes(rawHtml) {
      if (!totalFootnotes || !rawHtml) return rawHtml;
      return rawHtml.replace(/<sup>(\d+)<\/sup>|([¹²³⁴⁵⁶⁷⁸⁹])/g, (match, dig, uni) => {
        fnRefCounter += 1;
        const targetIdx = Math.min(fnRefCounter, totalFootnotes);
        const label = dig || SUPER_TO_NUM[uni] || String(targetIdx);
        return `<a class="fn-ref" id="fnref-${sec.id}-${targetIdx}" href="#${sec.id}-fn-${targetIdx}" data-fn-target="${targetIdx}" title="Xem chú thích ${targetIdx}"><sup>${label}</sup></a>`;
      });
    }

    // Build DOM
    const frag = document.createDocumentFragment();

    const header = document.createElement('header');
    header.className = 'chapter-header';
    if (sec.part) {
      const pTag = document.createElement('p');
      pTag.className = 'chapter-part-tag';
      pTag.textContent = sec.part;
      header.appendChild(pTag);
    }
    if (sec.label && sec.label !== sec.title) {
      const lbl = document.createElement('p');
      lbl.className = 'chapter-label';
      lbl.textContent = sec.label;
      header.appendChild(lbl);
    }
    const h1 = document.createElement('h1');
    h1.className = 'chapter-title';
    h1.textContent = sec.title;
    header.appendChild(h1);
    frag.appendChild(header);

    // Optional live filter bar for Chú mục (165 nhân vật)
    const isGlossary = sec.id === 'chu-muc';
    if (isGlossary && settings.mode === 'scroll') {
      const filterBar = document.createElement('div');
      filterBar.className = 'bio-filter-bar';
      filterBar.innerHTML = '<input type="search" id="bio-filter-input" class="bio-filter-input" placeholder="Lọc nhanh trong 165 nhân vật..." />';
      frag.appendChild(filterBar);
    }

    sec.blocks.forEach((b, bIdx) => {
      let el;
      if (b.type === 'h2') {
        el = document.createElement('h2');
        el.textContent = b.text;
      } else if (b.type === 'divider') {
        el = document.createElement('div');
        el.className = 'scene-divider';
        el.setAttribute('aria-hidden', 'true');
        el.textContent = b.text || '•';
      } else if (b.type === 'illustration') {
        el = document.createElement('figure');
        el.className = 'book-illustration';
        el.innerHTML = `<img src="${escapeHTML(b.src)}" alt="Minh họa Chuyện Với Thanh" loading="lazy" />`;
      } else if (b.type === 'verse') {
        el = document.createElement('div');
        el.className = 'verse';
        el.innerHTML = (b.lines || []).map((ln) => `<span class="verse-line">${escapeHTML(ln)}</span>`).join('');
      } else if (b.type === 'signature') {
        el = document.createElement('p');
        el.className = 'signature';
        el.innerHTML = b.html || `<strong>${escapeHTML(b.text)}</strong>`;
      } else if (b.type === 'footnotes') {
        el = document.createElement('aside');
        el.className = 'footnotes-box';
        const itemsHTML = (b.items || [])
          .map(
            (fn, idx) =>
              `<li id="fn-${sec.id}-${idx + 1}"><span class="fn-idx">${idx + 1}.</span> ${escapeHTML(fn.text)} <span class="fn-page">(tr. ${fn.page})</span> <a class="fn-back" href="#${sec.id}" data-fn-back="${idx + 1}" title="Quay lại vị trí đọc" aria-label="Quay lại vị trí đọc">↩</a></li>`
          )
          .join('');
        el.innerHTML = `<div class="footnotes-rule"></div><h3 class="footnotes-heading">Chú thích</h3><ul class="footnotes-list">${itemsHTML}</ul>`;
      } else if (b.type === 'quote') {
        el = document.createElement('blockquote');
        const p = document.createElement('p');
        p.innerHTML = linkifyFootnotes(b.html || escapeHTML(b.text));
        el.appendChild(p);
      } else if (b.type === 'ornament') {
        el = document.createElement('p');
        el.className = 'section-ornament';
        el.textContent = '• • •';
      } else if (b.type === 'bio') {
        el = document.createElement('p');
        el.className = 'bio-entry';
        el.dataset.searchText = stripDiacritics(`${b.num} ${b.name} ${b.text}`);
        el.innerHTML = `<span class="bio-num">${b.num}.</span> <span class="bio-name">${escapeHTML(b.name)}</span> ${escapeHTML(b.text)}`;
      } else if (b.type === 'dialogue') {
        el = document.createElement('p');
        el.className = 'dialogue' + (b.italic ? ' italic-block' : '');
        el.innerHTML = linkifyFootnotes(b.html || escapeHTML(b.text));
      } else {
        el = document.createElement('p');
        const cls = [];
        if (b.dropcap) cls.push('dropcap');
        else if (b.noIndent) cls.push('no-indent');
        if (b.italic) cls.push('italic-block');
        if (cls.length) el.className = cls.join(' ');
        el.innerHTML = linkifyFootnotes(b.html || escapeHTML(b.text));
      }
      el.dataset.blockIdx = String(bIdx);
      frag.appendChild(el);
    });

    chapterContent.innerHTML = '';
    chapterContent.style.transform = '';
    chapterContent.appendChild(frag);

    if (isGlossary && settings.mode === 'scroll') {
      const inp = $('bio-filter-input');
      if (inp) {
        inp.addEventListener('input', () => {
          const q = stripDiacritics(inp.value.trim());
          chapterContent.querySelectorAll('.bio-entry').forEach((entry) => {
            entry.style.display = !q || entry.dataset.searchText.includes(q) ? '' : 'none';
          });
        });
      }
    }

    // Update chapter nav buttons
    const prevSec = book.sections[currentSectionIdx - 1];
    const nextSec = book.sections[currentSectionIdx + 1];
    btnPrevChapter.disabled = !prevSec;
    prevChapterName.textContent = prevSec ? formatSecShort(prevSec) : '';
    btnNextChapter.disabled = !nextSec;
    nextChapterName.textContent = nextSec ? formatSecShort(nextSec) : '';

    const shortTitle = formatSecShort(sec);
    hudChapterTitle.textContent = shortTitle;
    runningChapterLabel.textContent = shortTitle;

    // Position restoration
    if (settings.mode === 'paginated') {
      requestAnimationFrame(() => {
        layoutPaginated(ratio);
        if (highlightBlockIdx != null) jumpToBlockPaginated(highlightBlockIdx);
      });
    } else {
      chapterContent.style.columnWidth = '';
      requestAnimationFrame(() => {
        if (highlightBlockIdx != null) {
          const target = chapterContent.querySelector(`[data-block-idx="${highlightBlockIdx}"]`);
          if (target) {
            target.scrollIntoView({ behavior: 'instant', block: 'center' });
            target.classList.add('search-flash');
          }
        } else if (ratio > 0) {
          const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
          window.scrollTo(0, Math.round(ratio * maxScroll));
        } else {
          window.scrollTo(0, 0);
        }
        saveProgress(ratio);
        updateProgressUI();
      });
    }

    updateBookmarkIcon();
    highlightActiveTOC();
  }

  function formatSecShort(sec) {
    return sec.label === sec.title ? sec.title : `${sec.label}: ${sec.title}`;
  }

  // ================= PAGINATED (KINDLE) LAYOUT =================
  function layoutPaginated(targetRatio = 0) {
    const stageWidth = readerStage.clientWidth;
    const padX = Math.min(40, Math.max(20, Math.round(stageWidth * 0.06)));
    const colW = Math.min(680, stageWidth - padX * 2);
    const gap = stageWidth - colW; // centers each column cleanly in viewport!

    chapterContent.style.padding = `0 ${Math.round((stageWidth - colW) / 2)}px`;
    chapterContent.style.columnWidth = `${colW}px`;
    chapterContent.style.columnGap = `${gap}px`;
    chapterContent.style.transform = 'translateX(0px)';

    columnStep = colW + gap; // == stageWidth
    const scrollW = chapterContent.scrollWidth;
    totalPages = Math.max(1, Math.round(scrollW / columnStep));
    currentPage = Math.max(0, Math.min(totalPages - 1, Math.round(targetRatio * (totalPages - 1))));
    applyPageTransform(false);
  }

  function applyPageTransform(animate = true) {
    chapterContent.style.transition = animate ? 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)' : 'none';
    chapterContent.style.transform = `translateX(${-currentPage * columnStep}px)`;
    const ratio = totalPages > 1 ? currentPage / (totalPages - 1) : 0;
    saveProgress(ratio);
    updateProgressUI();
  }

  function jumpToBlockPaginated(blockIdx) {
    const target = chapterContent.querySelector(`[data-block-idx="${blockIdx}"]`);
    if (!target) return;
    const left = target.offsetLeft;
    currentPage = Math.max(0, Math.min(totalPages - 1, Math.floor(left / columnStep)));
    applyPageTransform(false);
    target.classList.add('search-flash');
  }

  function nextPage() {
    if (currentPage < totalPages - 1) {
      currentPage++;
      applyPageTransform(true);
    } else if (currentSectionIdx < book.sections.length - 1) {
      loadSection(currentSectionIdx + 1, 0);
    } else {
      showToast('Bạn đã đọc hết cuốn sách!');
    }
  }

  function prevPage() {
    if (currentPage > 0) {
      currentPage--;
      applyPageTransform(true);
    } else if (currentSectionIdx > 0) {
      loadSection(currentSectionIdx - 1, 1);
    }
  }

  // ================= PROGRESS & HUD =================
  function getCurrentRatio() {
    if (settings.mode === 'paginated') {
      return totalPages > 1 ? currentPage / (totalPages - 1) : 0;
    }
    const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
    if (maxScroll <= 0) return 0;
    return Math.max(0, Math.min(1, window.scrollY / maxScroll));
  }

  function computeOverallPct(secIdx, ratio) {
    const wordsRead = cumulativeWords[secIdx] + sectionWordCounts[secIdx] * ratio;
    return Math.min(100, Math.max(0, Math.round((wordsRead / totalBookWords) * 100)));
  }

  function saveProgress(ratio) {
    progress = {
      sectionIdx: currentSectionIdx,
      ratio: Number(ratio.toFixed(4)),
      started: true,
    };
    saveJSON(STORAGE_PROGRESS, progress);
  }

  function updateProgressUI() {
    const ratio = getCurrentRatio();
    const overallPct = computeOverallPct(currentSectionIdx, ratio);
    const wordsRemaining = Math.round(sectionWordCounts[currentSectionIdx] * (1 - ratio));
    const minsLeft = Math.max(1, Math.round(wordsRemaining / 220));

    runningTimeLeft.textContent = `Còn ~${minsLeft} phút trong chương`;
    if (settings.mode === 'paginated') {
      runningPageInfo.textContent = `Trang ${currentPage + 1}/${totalPages} · ${overallPct}%`;
      hudProgressLeft.textContent = `Trang ${currentPage + 1}/${totalPages}`;
      progressSlider.max = String(Math.max(1, totalPages - 1));
      progressSlider.value = String(currentPage);
    } else {
      runningPageInfo.textContent = `${overallPct}%`;
      hudProgressLeft.textContent = formatSecShort(book.sections[currentSectionIdx]);
      progressSlider.max = '100';
      progressSlider.value = String(Math.round(ratio * 100));
    }
    hudProgressRight.textContent = `${overallPct}%`;
  }

  function setHUD(visible) {
    hudVisible = visible;
    readerView.classList.toggle('hud-hidden', !visible);
  }

  // ================= TOC & BOOKMARKS =================
  function renderTOC() {
    const panel = $('toc-panel');
    panel.innerHTML = '';
    let lastPart = null;

    book.sections.forEach((sec, idx) => {
      if (sec.part && sec.part !== lastPart) {
        const pHead = document.createElement('div');
        pHead.className = 'toc-part-header';
        pHead.textContent = sec.part;
        panel.appendChild(pHead);
        lastPart = sec.part;
      }
      const btn = document.createElement('button');
      btn.className = 'toc-item';
      btn.dataset.idx = String(idx);
      const labelHTML = sec.label !== sec.title ? `<span class="toc-item-label">${escapeHTML(sec.label)}</span>` : '';
      const pageHTML = sec.bookPageStart ? `<span class="toc-item-page">tr. ${sec.bookPageStart}</span>` : '';
      btn.innerHTML = `<span>${labelHTML}${escapeHTML(sec.title)}</span>${pageHTML}`;
      btn.addEventListener('click', () => {
        closeAllOverlays();
        openReader(idx, 0);
      });
      panel.appendChild(btn);
    });
    highlightActiveTOC();
  }

  function highlightActiveTOC() {
    document.querySelectorAll('.toc-item').forEach((el) => {
      el.classList.toggle('active', Number(el.dataset.idx) === currentSectionIdx);
    });
  }

  function toggleBookmark() {
    const ratio = getCurrentRatio();
    const existingIdx = bookmarks.findIndex(
      (b) => b.sectionIdx === currentSectionIdx && Math.abs(b.ratio - ratio) < 0.08
    );
    if (existingIdx >= 0) {
      bookmarks.splice(existingIdx, 1);
      showToast('Đã bỏ đánh dấu');
    } else {
      const sec = book.sections[currentSectionIdx];
      bookmarks.unshift({
        id: Date.now(),
        sectionIdx: currentSectionIdx,
        ratio: Number(ratio.toFixed(3)),
        title: formatSecShort(sec),
        pct: computeOverallPct(currentSectionIdx, ratio),
        createdAt: new Date().toLocaleDateString('vi-VN'),
      });
      showToast('Đã đánh dấu trang này');
    }
    saveJSON(STORAGE_BOOKMARKS, bookmarks);
    updateBookmarkIcon();
    renderBookmarks();
  }

  function updateBookmarkIcon() {
    const ratio = getCurrentRatio();
    const isMarked = bookmarks.some(
      (b) => b.sectionIdx === currentSectionIdx && Math.abs(b.ratio - ratio) < 0.08
    );
    btnBookmark.classList.toggle('bookmarked', isMarked);
    iconBookmarkSvg.setAttribute('fill', isMarked ? 'currentColor' : 'none');
    bookmarkCountEl.textContent = String(bookmarks.length);
  }

  function renderBookmarks() {
    const panel = $('bookmarks-panel');
    bookmarkCountEl.textContent = String(bookmarks.length);
    if (!bookmarks.length) {
      panel.innerHTML = '<div class="empty-state">Chưa có đánh dấu nào.<br/>Chạm biểu tượng đánh dấu ở thanh trên khi đang đọc để lưu lại vị trí.</div>';
      return;
    }
    panel.innerHTML = '';
    bookmarks.forEach((bm) => {
      const row = document.createElement('div');
      row.className = 'bookmark-item';
      row.innerHTML = `
        <button class="bookmark-go">
          <span class="bookmark-title">${escapeHTML(bm.title)}</span>
          <span class="bookmark-meta">${bm.pct}% · ${escapeHTML(bm.createdAt)}</span>
        </button>
        <button class="bookmark-del" aria-label="Xóa đánh dấu">✕</button>
      `;
      row.querySelector('.bookmark-go').addEventListener('click', () => {
        closeAllOverlays();
        openReader(bm.sectionIdx, bm.ratio);
      });
      row.querySelector('.bookmark-del').addEventListener('click', () => {
        bookmarks = bookmarks.filter((x) => x.id !== bm.id);
        saveJSON(STORAGE_BOOKMARKS, bookmarks);
        updateBookmarkIcon();
        renderBookmarks();
      });
      panel.appendChild(row);
    });
  }

  // ================= FULL-TEXT SEARCH =================
  const searchInput = $('search-input');
  const searchStatus = $('search-status');
  const searchResults = $('search-results');

  let searchDebounce = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(runSearch, 180);
  });

  function runSearch() {
    const rawQ = searchInput.value.trim();
    if (rawQ.length < 2) {
      searchStatus.textContent = 'Nhập ít nhất 2 ký tự để tìm trong toàn bộ cuốn sách.';
      searchResults.innerHTML = '';
      return;
    }

    const normQ = stripDiacritics(rawQ);
    const hits = [];
    const MAX_HITS = 80;

    for (let sIdx = 0; sIdx < book.sections.length && hits.length < MAX_HITS; sIdx++) {
      const sec = book.sections[sIdx];
      for (let bIdx = 0; bIdx < sec.blocks.length && hits.length < MAX_HITS; bIdx++) {
        const b = sec.blocks[bIdx];
        const fullText = b.name ? `${b.name} ${b.text}` : (b.text || '');
        const normText = stripDiacritics(fullText);
        const pos = normText.indexOf(normQ);
        if (pos !== -1) {
          const start = Math.max(0, pos - 48);
          const end = Math.min(fullText.length, pos + rawQ.length + 72);
          const prefix = start > 0 ? '…' : '';
          const suffix = end < fullText.length ? '…' : '';
          const before = escapeHTML(fullText.slice(start, pos));
          const match = escapeHTML(fullText.slice(pos, pos + rawQ.length));
          const after = escapeHTML(fullText.slice(pos + rawQ.length, end));
          hits.push({
            sIdx,
            bIdx,
            chTitle: formatSecShort(sec),
            snippetHTML: `${prefix}${before}<mark>${match}</mark>${after}${suffix}`,
          });
        }
      }
    }

    searchStatus.textContent = hits.length
      ? `Tìm thấy ${hits.length}${hits.length >= MAX_HITS ? '+' : ''} kết quả`
      : 'Không tìm thấy kết quả phù hợp.';

    searchResults.innerHTML = '';
    hits.forEach((h) => {
      const btn = document.createElement('button');
      btn.className = 'search-hit';
      btn.innerHTML = `<div class="search-hit-ch">${escapeHTML(h.chTitle)}</div><div class="search-hit-snippet">${h.snippetHTML}</div>`;
      btn.addEventListener('click', () => {
        closeAllOverlays();
        openReader(h.sIdx, 0, h.bIdx);
      });
      searchResults.appendChild(btn);
    });
  }

  // ================= OVERLAYS =================
  function openOverlay(el) {
    closeAllOverlays();
    backdrop.classList.remove('hidden');
    el.classList.remove('hidden');
  }

  function closeAllOverlays() {
    backdrop.classList.add('hidden');
    tocDrawer.classList.add('hidden');
    searchDrawer.classList.add('hidden');
    settingsSheet.classList.add('hidden');
  }

  // ================= EVENT BINDINGS =================
  btnStart.addEventListener('click', () => openReader(currentSectionIdx, progress.ratio || 0));
  btnCoverToc.addEventListener('click', () => {
    renderTOC();
    renderBookmarks();
    openOverlay(tocDrawer);
  });

  $('btn-back-cover').addEventListener('click', showCover);
  $('btn-toc').addEventListener('click', () => {
    renderTOC();
    renderBookmarks();
    openOverlay(tocDrawer);
  });
  $('btn-search').addEventListener('click', () => {
    openOverlay(searchDrawer);
    setTimeout(() => searchInput.focus(), 60);
  });
  $('btn-settings').addEventListener('click', () => openOverlay(settingsSheet));
  btnBookmark.addEventListener('click', toggleBookmark);

  backdrop.addEventListener('click', closeAllOverlays);
  document.querySelectorAll('.close-drawer').forEach((btn) => {
    btn.addEventListener('click', closeAllOverlays);
  });

  // Drawer tabs (TOC vs Bookmarks)
  document.querySelectorAll('.drawer-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.drawer-tab').forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      const isToc = tab.dataset.tab === 'toc';
      $('toc-panel').classList.toggle('hidden', !isToc);
      $('bookmarks-panel').classList.toggle('hidden', isToc);
    });
  });

  // Chapter footer buttons (scroll mode)
  btnPrevChapter.addEventListener('click', () => {
    if (currentSectionIdx > 0) loadSection(currentSectionIdx - 1, 0);
  });
  btnNextChapter.addEventListener('click', () => {
    if (currentSectionIdx < book.sections.length - 1) loadSection(currentSectionIdx + 1, 0);
  });

  // HUD scrubber & prev/next
  progressSlider.addEventListener('input', () => {
    if (settings.mode === 'paginated') {
      currentPage = Number(progressSlider.value);
      applyPageTransform(false);
    } else {
      const ratio = Number(progressSlider.value) / 100;
      const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      window.scrollTo(0, Math.round(ratio * maxScroll));
      saveProgress(ratio);
      updateProgressUI();
    }
  });

  $('hud-prev-btn').addEventListener('click', () => {
    if (settings.mode === 'paginated') prevPage();
    else if (currentSectionIdx > 0) loadSection(currentSectionIdx - 1, 0);
  });

  $('hud-next-btn').addEventListener('click', () => {
    if (settings.mode === 'paginated') nextPage();
    else if (currentSectionIdx < book.sections.length - 1) loadSection(currentSectionIdx + 1, 0);
  });

  // Tap to toggle HUD in Scroll mode
  readerStage.addEventListener('click', (e) => {
    if (settings.mode !== 'scroll') return;
    if (e.target.closest('button, a, input, .chapter-footer-nav')) return;
    const sel = window.getSelection();
    if (sel && sel.toString().length > 0) return;
    setHUD(!hudVisible);
  });

  // Paginated tap zones
  $('tap-prev').addEventListener('click', () => { setHUD(false); prevPage(); });
  $('tap-next').addEventListener('click', () => { setHUD(false); nextPage(); });
  $('tap-center').addEventListener('click', () => setHUD(!hudVisible));

  // Touch swipe for Paginated mode
  let touchStartX = 0;
  let touchStartY = 0;
  readerView.addEventListener('touchstart', (e) => {
    if (settings.mode !== 'paginated' || e.touches.length !== 1) return;
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
  }, { passive: true });

  readerView.addEventListener('touchend', (e) => {
    if (settings.mode !== 'paginated' || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = e.changedTouches[0].clientY - touchStartY;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      setHUD(false);
      if (dx < 0) nextPage();
      else prevPage();
    }
  }, { passive: true });

  // Scroll listener (throttled)
  let scrollTick = false;
  window.addEventListener('scroll', () => {
    if (readerView.classList.contains('hidden') || settings.mode !== 'scroll') return;
    if (!scrollTick) {
      scrollTick = true;
      requestAnimationFrame(() => {
        const ratio = getCurrentRatio();
        saveProgress(ratio);
        updateProgressUI();
        updateBookmarkIcon();
        scrollTick = false;
      });
    }
  }, { passive: true });

  // Resize relayout for paginated mode
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    if (readerView.classList.contains('hidden') || settings.mode !== 'paginated') return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => layoutPaginated(getCurrentRatio()), 120);
  });

  // Keyboard shortcuts (desktop)
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeAllOverlays();
      return;
    }
    if (readerView.classList.contains('hidden')) return;
    if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
    if (e.key === 'ArrowRight') {
      if (settings.mode === 'paginated') nextPage();
      else if (currentSectionIdx < book.sections.length - 1) loadSection(currentSectionIdx + 1, 0);
    } else if (e.key === 'ArrowLeft') {
      if (settings.mode === 'paginated') prevPage();
      else if (currentSectionIdx > 0) loadSection(currentSectionIdx - 1, 0);
    }
  });

  // Settings controls
  document.querySelectorAll('.theme-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      settings.theme = btn.dataset.theme;
      applySettings();
    });
  });

  document.querySelectorAll('#mode-segmented .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const oldRatio = getCurrentRatio();
      settings.mode = btn.dataset.mode;
      progress.ratio = oldRatio;
      applySettings();
      if (!readerView.classList.contains('hidden')) {
        loadSection(currentSectionIdx, oldRatio);
      }
    });
  });

  document.querySelectorAll('#font-segmented .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      settings.font = btn.dataset.font;
      applySettings();
    });
  });

  document.querySelectorAll('#leading-segmented .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      settings.leading = Number(btn.dataset.leading);
      applySettings();
    });
  });

  document.querySelectorAll('#align-segmented .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      settings.align = btn.dataset.align;
      applySettings();
    });
  });

  $('font-size-slider').addEventListener('input', (e) => {
    settings.fontSize = Number(e.target.value);
    applySettings();
  });
  $('btn-font-dec').addEventListener('click', () => {
    settings.fontSize = Math.max(14, settings.fontSize - 1);
    applySettings();
  });
  $('btn-font-inc').addEventListener('click', () => {
    settings.fontSize = Math.min(28, settings.fontSize + 1);
    applySettings();
  });

  // Footnote link click delegation (jump to footnote & back)
  chapterContent.addEventListener('click', (e) => {
    const ref = e.target.closest('a.fn-ref');
    if (ref) {
      e.preventDefault();
      e.stopPropagation();
      const sec = book.sections[currentSectionIdx];
      const n = ref.dataset.fnTarget;
      const target = document.getElementById(`fn-${sec.id}-${n}`);
      if (target) {
        history.pushState({ sectionId: sec.id, fnIdx: n, fromRef: ref.id }, '', `#${sec.id}-fn-${n}`);
        jumpToElement(target);
      }
      return;
    }
    const back = e.target.closest('a.fn-back');
    if (back) {
      e.preventDefault();
      e.stopPropagation();
      const sec = book.sections[currentSectionIdx];
      const n = back.dataset.fnBack;
      const refEl = document.getElementById(`fnref-${sec.id}-${n}`);
      if (refEl) {
        history.pushState({ sectionId: sec.id }, '', `#${sec.id}`);
        jumpToElement(refEl);
      }
    }
  });

  // URL hash navigation & browser Back/Forward support
  function navigateFromHash() {
    const raw = (window.location.hash || '').replace(/^#/, '').trim();
    if (!raw || raw === 'cover') {
      if (!readerView.classList.contains('hidden')) showCover(false);
      return;
    }
    const fnMatch = raw.match(/^([a-z0-9-]+)-fn-(\d+)$/);
    const secId = fnMatch ? fnMatch[1] : raw;
    const fnNum = fnMatch ? fnMatch[2] : null;
    const secIdx = book.sections.findIndex((s) => s.id === secId);
    if (secIdx < 0) return;

    const alreadyOpen = !readerView.classList.contains('hidden') && currentSectionIdx === secIdx;
    if (!alreadyOpen) {
      openReader(secIdx, 0, null, false);
    }
    if (fnNum) {
      requestAnimationFrame(() => {
        const target = document.getElementById(`fn-${secId}-${fnNum}`);
        if (target) jumpToElement(target);
      });
    }
  }

  window.addEventListener('popstate', navigateFromHash);
  window.addEventListener('hashchange', navigateFromHash);

  // ================= OFFLINE / PWA SUPPORT =================
  const btnOffline = $('btn-offline');
  const btnOfflineLabel = $('btn-offline-label');
  const iconOfflineSvg = $('icon-offline-svg');
  const offlineSettingGroup = $('offline-setting-group');
  const offlineStatusBadge = $('offline-status-badge');
  const btnSettingsOffline = $('btn-settings-offline');
  const btnSettingsOfflineClear = $('btn-settings-offline-clear');

  const SVG_DOWNLOAD =
    '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>';
  const SVG_CHECK = '<polyline points="20 6 9 17 4 12"/>';

  let offlineReady = false;
  let offlineBusy = false;

  function setOfflineUI(state, detail) {
    if (!btnOffline || !btnSettingsOffline) return;
    if (state === 'unsupported') {
      btnOffline.classList.add('hidden');
      if (offlineSettingGroup) offlineSettingGroup.classList.add('hidden');
      return;
    }

    if (state === 'loading') {
      offlineBusy = true;
      btnOffline.disabled = true;
      btnSettingsOffline.disabled = true;
      btnOffline.classList.remove('is-ready');
      btnSettingsOffline.classList.remove('is-ready');
      const label = detail || 'Đang lưu offline...';
      btnOfflineLabel.textContent = label;
      btnSettingsOffline.textContent = label;
      if (offlineStatusBadge) offlineStatusBadge.textContent = 'Đang tải...';
      return;
    }

    offlineBusy = false;
    btnOffline.disabled = false;
    btnSettingsOffline.disabled = false;

    if (state === 'ready') {
      offlineReady = true;
      btnOffline.classList.add('is-ready');
      btnSettingsOffline.classList.add('is-ready');
      if (iconOfflineSvg) iconOfflineSvg.innerHTML = SVG_CHECK;
      btnOfflineLabel.textContent = 'Sẵn sàng đọc offline';
      btnSettingsOffline.textContent = 'Cập nhật bản offline';
      if (offlineStatusBadge) offlineStatusBadge.textContent = 'Đã lưu';
      if (btnSettingsOfflineClear) btnSettingsOfflineClear.classList.remove('hidden');
    } else {
      offlineReady = false;
      btnOffline.classList.remove('is-ready');
      btnSettingsOffline.classList.remove('is-ready');
      if (iconOfflineSvg) iconOfflineSvg.innerHTML = SVG_DOWNLOAD;
      btnOfflineLabel.textContent = 'Lưu đọc offline';
      btnSettingsOffline.textContent = 'Lưu toàn bộ sách (~2,6 MB)';
      if (offlineStatusBadge) offlineStatusBadge.textContent = 'Chưa lưu';
      if (btnSettingsOfflineClear) btnSettingsOfflineClear.classList.add('hidden');
    }
  }

  async function sendSWMessage(payload) {
    const reg = await navigator.serviceWorker.ready;
    const worker = reg.active || navigator.serviceWorker.controller;
    if (!worker) throw new Error('Service Worker chưa sẵn sàng');
    return new Promise((resolve, reject) => {
      const channel = new MessageChannel();
      const timer = setTimeout(() => reject(new Error('Hết thời gian chờ')), 60000);
      channel.port1.onmessage = (event) => {
        clearTimeout(timer);
        resolve(event.data);
      };
      worker.postMessage(payload, [channel.port2]);
    });
  }

  async function refreshOfflineStatus() {
    try {
      const status = await sendSWMessage({ type: 'CHECK_STATUS' });
      setOfflineUI(status && status.ready ? 'ready' : 'idle');
    } catch {
      setOfflineUI('idle');
    }
  }

  async function saveForOffline(force) {
    if (offlineBusy) return;
    if (!navigator.onLine && !offlineReady) {
      showToast('Cần kết nối mạng lần đầu để lưu sách offline.');
      return;
    }
    setOfflineUI('loading', 'Đang lưu offline...');
    try {
      if (navigator.storage && navigator.storage.persist) {
        navigator.storage.persist().catch(() => {});
      }
      const res = await sendSWMessage({ type: 'CACHE_ALL', force: Boolean(force) });
      if (res && res.ok) {
        setOfflineUI('ready');
        showToast(
          force
            ? 'Đã cập nhật bản đọc offline!'
            : 'Đã lưu toàn bộ sách — sẵn sàng đọc trên máy bay!'
        );
      } else {
        setOfflineUI('idle');
        showToast('Chưa lưu đủ tệp. Vui lòng thử lại khi có mạng.');
      }
    } catch {
      setOfflineUI(offlineReady ? 'ready' : 'idle');
      showToast('Không thể lưu offline lúc này. Vui lòng thử lại.');
    }
  }

  async function clearOfflineCache() {
    if (offlineBusy) return;
    try {
      await sendSWMessage({ type: 'CLEAR_CACHE' });
      setOfflineUI('idle');
      showToast('Đã xóa dữ liệu đọc offline.');
    } catch {
      showToast('Không thể xóa dữ liệu offline.');
    }
  }

  function initOfflineSupport() {
    if (!('serviceWorker' in navigator) || !('caches' in window)) {
      setOfflineUI('unsupported');
      return;
    }

    navigator.serviceWorker.addEventListener('message', (event) => {
      const data = event.data || {};
      if (data.type === 'OFFLINE_PROGRESS' && offlineBusy) {
        setOfflineUI('loading', `Đang lưu (${data.done}/${data.total})...`);
      }
    });

    if (btnOffline) {
      btnOffline.addEventListener('click', () => {
        if (offlineReady && !navigator.onLine) {
          showToast('Sách đã sẵn sàng đọc offline!');
          return;
        }
        saveForOffline(offlineReady);
      });
    }

    if (btnSettingsOffline) {
      btnSettingsOffline.addEventListener('click', () => saveForOffline(offlineReady));
    }

    if (btnSettingsOfflineClear) {
      btnSettingsOfflineClear.addEventListener('click', clearOfflineCache);
    }

    navigator.serviceWorker
      .register('./sw.js', { scope: './' })
      .then(() => refreshOfflineStatus())
      .catch(() => setOfflineUI('unsupported'));
  }

  // ================= INIT =================
  applySettings();
  renderCover();
  renderTOC();
  renderBookmarks();
  initOfflineSupport();
  if (window.location.hash) {
    navigateFromHash();
  }
})();
