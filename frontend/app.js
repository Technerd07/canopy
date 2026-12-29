let ADMIN_USERS = [];
let CURRENT_USER = null;

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_MEDIA_ITEMS = 10;
const SAVED_KEY = 'canopy_saved_v1';

const GENERAL_CATEGORY = 'General';
const MOMENTS_CATEGORY = 'Moments';
const COLLECTIONS = ['Snapshots', 'Technology', 'News & Politics', 'Journal & Mindfulness', 'Random'];
const SECTIONS = [
  { id: 'All', label: 'all' },
  { id: GENERAL_CATEGORY, label: 'notices' },
  { id: MOMENTS_CATEGORY, label: 'day-to-day' },
  ...COLLECTIONS.map(c => ({ id: c, label: c.toLowerCase() })),
  { id: 'Saved', label: 'saved' }
];
const collapsedThreads = new Set();

const escapeHtml = (str) => String(str).replace(/[&<>"']/g, (m) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[m]));
const normName = (name) => String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();

// ================= BACKEND API CLIENT =================
async function apiJson(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

const Api = {
  getAdmins: () => apiJson('/api/auth/admins'),
  getMe: () => apiJson('/api/auth/me'),
  login: (username, passphrase) => apiJson('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, passphrase }) }),
  logout: () => apiJson('/api/auth/logout', { method: 'POST' }),
  getPosts: () => apiJson('/api/posts'),
  getPost: (id) => apiJson(`/api/posts/${id}`),
  createPost: (payload) => apiJson('/api/posts', { method: 'POST', body: JSON.stringify(payload) }),
  updatePost: (id, payload) => apiJson(`/api/posts/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deletePost: (id) => apiJson(`/api/posts/${id}`, { method: 'DELETE' }),
  votePost: (id) => apiJson(`/api/posts/${id}/vote`, { method: 'POST' }),
  createComment: (postId, payload) => apiJson(`/api/posts/${postId}/comments`, { method: 'POST', body: JSON.stringify(payload) }),
  deleteComment: (id) => apiJson(`/api/comments/${id}`, { method: 'DELETE' }),
  voteComment: (id) => apiJson(`/api/comments/${id}/vote`, { method: 'POST' }),
  async uploadFiles(files) {
    const fd = new FormData();
    for (const file of files) fd.append('files', file);
    const res = await fetch('/api/uploads', { method: 'POST', credentials: 'same-origin', body: fd });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Upload failed (${res.status})`);
    return data.media || [];
  }
};

// ================= AUTH & DOMAINS =================
const getCurrentUser = () => CURRENT_USER;
const isAdmin = (u) => Boolean(u && u.role === 'admin');
const getAdminTitle = (name) => (ADMIN_USERS.find(u => normName(u.name) === normName(name)) || {}).title || '';

function renderAdminMark(role, authorName = '') {
  if (role !== 'admin') return '';
  const title = authorName ? getAdminTitle(authorName) : '';
  return `<span class="admin-mark" title="${escapeHtml(title ? `Admin · ${title}` : 'Admin')}">ADMIN</span>`;
}

function getInitials(name) {
  const parts = String(name || '?').trim().split(/\s+/);
  return parts.length > 1 ? (parts[0][0] + parts[1][0]).toUpperCase() : parts[0].slice(0, 2).toUpperCase();
}

function isReservedAuthorName(name) {
  if (isAdmin(getCurrentUser())) return false;
  const n = normName(name);
  return Boolean(n && ADMIN_USERS.some(u => normName(u.name) === n || normName(u.id) === n));
}

const DOMAINS = [
  { id: 'general', label: 'notice', section: GENERAL_CATEGORY, keywords: /\b(announcement|notice|guideline|changelog|welcome)\b/i },
  { id: 'moments', label: 'daily', section: MOMENTS_CATEGORY, keywords: /\b(day to day|daily|moment|today|weekend|trip|walk)\b/i },
  { id: 'tech', label: 'tech', section: 'Technology', keywords: /\b(code|linux|docker|podman|nginx|k8s|kubernetes|postgres|sql|rust|python|js|react|api|server|cli|bash|git)\b/i },
  { id: 'ai', label: 'ai/ml', section: 'Technology', keywords: /\b(ai|llm|neural|transformer|gpt|mistral|model|lora|gguf|inference)\b/i },
  { id: 'photo', label: 'photo', section: 'Snapshots', keywords: /\b(photo|photography|camera|lens|film|cinema|video|sunset|snapshot)\b/i },
  { id: 'nature', label: 'nature', section: 'Snapshots', keywords: /\b(nature|forest|tree|mountain|coast|garden|hiking|coffee|morning)\b/i },
  { id: 'politics', label: 'policy', section: 'News & Politics', keywords: /\b(politics|policy|government|election|parliament|geopolitics|news|world|economy)\b/i },
  { id: 'medical', label: 'health', section: 'News & Politics', keywords: /\b(medical|medicine|clinical|health|vaccine|pubmed|who|trial)\b/i },
  { id: 'mindfulness', label: 'notes', section: 'Journal & Mindfulness', keywords: /\b(vedanta|advaita|upanishad|gita|mindfulness|meditation|dharma|awareness|philosophy)\b/i },
  { id: 'random', label: 'misc', section: 'Random', keywords: /\b(random|misc|curious|trivia)\b/i }
];

const getHostname = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
const getDomainObj = (id) => DOMAINS.find(d => d.id === id) || DOMAINS[DOMAINS.length - 1];

function detectDomainFromText(text, url = '') {
  const combined = `${text} ${url}`;
  for (const d of DOMAINS) {
    if (d.id === 'general' && !isAdmin(getCurrentUser())) continue;
    if (d.keywords.test(combined)) return d.id;
  }
  if (/pubmed|who\.int/i.test(url)) return 'medical';
  if (/github\.com/i.test(url)) return 'tech';
  return 'random';
}

// Monochrome Icons
const LINK_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';
const EDIT_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>';
const TRASH_SVG = '<svg class="trash-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><g class="trash-lid"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/></g><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>';
const EYE_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
const COMMENT_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
const PLAY_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" style="margin-left:2px;"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
const UPVOTE_SVG = (active, size = 13) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${active ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>`;
const BOOKMARK_SVG = (saved) => `<svg width="13" height="13" viewBox="0 0 24 24" fill="${saved ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2Z"/></svg>`;

// ================= STATE =================
const state = {
  posts: [], loaded: false,
  voted: new Set(), upvotedComments: new Set(),
  saved: new Set(JSON.parse(localStorage.getItem(SAVED_KEY) || '[]')),
  view: 'All', sort: 'top', query: '',
  activePostId: null, editingPostId: null, pendingDeleteId: null,
  replyingToId: null, scatterPostId: null,
  lightboxPostId: null, lightboxIndex: 0,
  selectedDomain: 'random',
  manualDomainOverride: false, manualSectionOverride: false,
  pendingMedia: [], dragMediaIndex: null,
  savedScrollY: 0, isTransitioning: false, feedNeedsRefresh: false
};

const formatViews = (n = 0) => n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(n);
const formatBytes = (b) => b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(1)} MB`;
const timeAgo = (iso) => {
  const mins = Math.floor((Date.now() - new Date(iso)) / 60000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  return hrs < 24 ? `${hrs}h` : `${Math.floor(hrs / 24)}d`;
};
const getPostMedia = (p) => Array.isArray(p.media) ? p.media : [];
const countAllComments = (p) => (p.comments || []).reduce((a, c) => a + 1 + (c.replies ? c.replies.length : 0), 0);

let toastTimer;
function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2100);
}

// ================= BOOTSTRAP =================
async function bootstrapApp() {
  try {
    const [adminsRes, meRes, postsRes] = await Promise.all([
      Api.getAdmins().catch(() => ({ admins: [] })),
      Api.getMe().catch(() => ({ user: null })),
      Api.getPosts()
    ]);
    ADMIN_USERS = adminsRes.admins || [];
    CURRENT_USER = meRes.user || null;
    state.posts = postsRes.posts || [];
    state.voted = new Set(postsRes.votedPostIds || []);
    state.upvotedComments = new Set(postsRes.votedCommentIds || []);
    state.loaded = true;
  } catch (err) {
    console.error('Bootstrap failed:', err);
    state.loaded = true;
    showToast('api unreachable');
  }

  renderAdminToggle(); syncAllAuthorInputs(); syncGeneralCategoryOption();
  renderDomainChips(); updateComposerMeta(); render();

  const hashMatch = window.location.hash.match(/^#post-(\d+)$/);
  if (hashMatch) openPostView(Number(hashMatch[1]), true);
}

// ================= MEDIA RENDERERS =================
function renderMediaCollage(post) {
  const items = getPostMedia(post);
  if (!items.length) return '';
  const visible = Math.min(items.length, 4), extra = items.length - 4;
  const tiles = items.slice(0, 4).map((item, idx) => {
    const isLastExtra = idx === 3 && extra > 0;
    if (item.type === 'video') {
      return `<div class="collage-tile video-tile" data-inline-video="true"><video src="${escapeHtml(item.url)}" playsinline preload="metadata"></video><div class="play-overlay"><div class="play-circle">${PLAY_ICON}</div></div><span class="media-badge">video</span>${isLastExtra ? `<div class="more-overlay">+${extra}</div>` : ''}</div>`;
    }
    return `<div class="collage-tile"><img src="${escapeHtml(item.url)}" alt="${escapeHtml(post.title || 'Media')} (${idx + 1})" loading="lazy" />${isLastExtra ? `<div class="more-overlay">+${extra}</div>` : ''}</div>`;
  }).join('');
  return `<div class="media-collage count-${visible}">${tiles}</div>`;
}

function renderMediaCarousel(post) {
  const items = getPostMedia(post);
  if (!items.length) return '';
  const multi = items.length > 1;
  const slides = items.map((item, idx) =>
    item.type === 'video'
      ? `<div class="carousel-slide video-slide"><video src="${escapeHtml(item.url)}" controls playsinline preload="metadata"></video></div>`
      : `<div class="carousel-slide" data-lightbox="${post.id}" data-media-index="${idx}"><img src="${escapeHtml(item.url)}" alt="${escapeHtml(post.title || 'Slide')} (${idx + 1})" loading="lazy" /></div>`
  ).join('');
  return `<div class="media-carousel" data-carousel="true"><div class="carousel-track">${slides}</div>${multi ? `<button type="button" class="carousel-nav carousel-prev" data-carousel-dir="-1">‹</button><button type="button" class="carousel-nav carousel-next" data-carousel-dir="1">›</button><span class="carousel-counter">1/${items.length}</span><div class="carousel-dots">${items.map((_, i) => `<button type="button" class="carousel-dot ${i === 0 ? 'active' : ''}" data-carousel-goto="${i}"></button>`).join('')}</div>` : ''}</div>`;
}

function updateCarouselIndicator(carousel) {
  const track = carousel.querySelector('.carousel-track');
  if (!track || !track.clientWidth) return;
  const idx = Math.round(track.scrollLeft / track.clientWidth);
  const total = carousel.querySelectorAll('.carousel-slide').length;
  const counter = carousel.querySelector('.carousel-counter');
  if (counter) counter.textContent = `${idx + 1}/${total}`;
  carousel.querySelectorAll('.carousel-dot').forEach((d, i) => d.classList.toggle('active', i === idx));
}

function pauseAllInlineVideos(exceptVideo = null) {
  document.querySelectorAll('.video-tile video').forEach(v => {
    if (v !== exceptVideo && !v.paused) { v.pause(); v.closest('.video-tile')?.classList.remove('playing'); }
  });
}

document.addEventListener('click', (e) => {
  const navBtn = e.target.closest('[data-carousel-dir]');
  if (navBtn) {
    e.stopPropagation();
    const c = navBtn.closest('[data-carousel]'), track = c && c.querySelector('.carousel-track');
    if (!track) return;
    track.querySelectorAll('video').forEach(v => v.pause());
    const total = c.querySelectorAll('.carousel-slide').length;
    const next = (Math.round(track.scrollLeft / (track.clientWidth || 1)) + Number(navBtn.dataset.carouselDir) + total) % total;
    track.scrollTo({ left: next * track.clientWidth, behavior: 'smooth' });
    return;
  }
  const dot = e.target.closest('[data-carousel-goto]');
  if (dot) {
    e.stopPropagation();
    const c = dot.closest('[data-carousel]'), track = c && c.querySelector('.carousel-track');
    if (track) { track.querySelectorAll('video').forEach(v => v.pause()); track.scrollTo({ left: Number(dot.dataset.carouselGoto) * track.clientWidth, behavior: 'smooth' }); }
  }
});

document.addEventListener('scroll', (e) => {
  if (e.target && e.target.classList && e.target.classList.contains('carousel-track')) {
    const c = e.target.closest('[data-carousel]');
    if (c) updateCarouselIndicator(c);
  }
}, true);

// ================= ADMIN UI SYNC =================
function renderAdminToggle() {
  const btn = document.getElementById('adminToggle'), user = getCurrentUser();
  if (isAdmin(user)) {
    btn.classList.add('admin-signed-in');
    btn.innerHTML = `<span class="live-dot"></span><span>${escapeHtml(user.name)}</span>`;
  } else {
    btn.classList.remove('admin-signed-in');
    btn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg><span>admin</span>`;
  }
}

function syncGeneralCategoryOption() {
  const opt = document.getElementById('generalCategoryOption'), sel = document.getElementById('fCategory');
  if (!opt || !sel) return;
  const admin = isAdmin(getCurrentUser());
  opt.disabled = !admin; opt.hidden = !admin;
  if (!admin && sel.value === GENERAL_CATEGORY) sel.value = 'Random';
}

function syncAuthorField(el) {
  if (!el) return;
  const user = getCurrentUser();
  if (isAdmin(user)) { el.value = user.name; el.readOnly = true; el.classList.add('admin-locked'); }
  else { if (el.classList.contains('admin-locked')) el.value = ''; el.readOnly = false; el.classList.remove('admin-locked'); }
}

function syncAllAuthorInputs() {
  syncAuthorField(document.getElementById('fAuthor'));
  syncAuthorField(document.getElementById('cAuthor'));
  document.querySelectorAll('.reply-author').forEach(syncAuthorField);
}

function setInlineError(el, msg) { if (el) { el.textContent = msg || ''; el.classList.toggle('visible', Boolean(msg)); } }

function openAdminModal() {
  const user = getCurrentUser(), form = document.getElementById('adminSignInForm'), out = document.getElementById('adminSignOutView');
  setInlineError(document.getElementById('adminSignInError'), '');
  if (isAdmin(user)) {
    document.getElementById('adminModalTitle').textContent = 'admin session';
    form.style.display = 'none'; out.style.display = 'block';
    document.getElementById('adminActiveName').textContent = user.name;
    document.getElementById('adminActiveBadge').innerHTML = renderAdminMark(user.role, user.name);
    const t = getAdminTitle(user.name);
    document.getElementById('adminActiveTitle').textContent = t ? `${t} · active` : 'active session';
    openModal('adminModal');
  } else {
    document.getElementById('adminModalTitle').textContent = 'admin sign in';
    form.style.display = 'flex'; out.style.display = 'none';
    document.getElementById('adminUsername').value = ''; document.getElementById('adminPassphrase').value = '';
    openModal('adminModal'); setTimeout(() => document.getElementById('adminUsername').focus(), 40);
  }
}

document.getElementById('adminToggle').onclick = openAdminModal;
document.getElementById('adminSignInForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const data = await Api.login(document.getElementById('adminUsername').value.trim(), document.getElementById('adminPassphrase').value);
    CURRENT_USER = data.user || null;
    closeModal('adminModal'); renderAdminToggle(); syncAllAuthorInputs(); syncGeneralCategoryOption(); renderDomainChips(); render();
    if (state.activePostId) { const p = state.posts.find(x => x.id === state.activePostId); if (p) { updatePostViewHeaderAndActions(p); renderThreads(p); } }
    showToast(`signed in: ${CURRENT_USER.name}`);
  } catch (err) {
    setInlineError(document.getElementById('adminSignInError'), err.message || 'Invalid credentials.');
    document.getElementById('adminPassphrase').select();
  }
});

document.getElementById('confirmSignOutBtn').onclick = async () => {
  const prev = getCurrentUser();
  await Api.logout().catch(() => {});
  CURRENT_USER = null;
  closeModal('adminModal'); renderAdminToggle(); syncAllAuthorInputs(); syncGeneralCategoryOption(); renderDomainChips(); render();
  if (state.activePostId) { const p = state.posts.find(x => x.id === state.activePostId); if (p) { updatePostViewHeaderAndActions(p); renderThreads(p); } }
  showToast(prev ? `signed out (${prev.name})` : 'signed out');
};

// ================= FEED RENDERING & ACTIONS =================
function getSectionCount(id) {
  if (id === 'All') return state.posts.length;
  if (id === 'Saved') return state.posts.filter(p => state.saved.has(p.id)).length;
  return state.posts.filter(p => p.category === id).length;
}

function renderSectionStrip() {
  document.getElementById('sectionStrip').innerHTML = SECTIONS.map(s => `
    <button type="button" class="sec-btn ${state.view === s.id && !state.activePostId ? 'active' : ''}" data-view="${escapeHtml(s.id)}">
      <span>${escapeHtml(s.label)}</span>
      <span class="sec-count">${getSectionCount(s.id)}</span>
    </button>`).join('');
}

async function toggleUpvote(id) {
  const post = state.posts.find(p => p.id === id); if (!post) return;
  try {
    const res = await Api.votePost(id);
    if (res.voted) state.voted.add(id); else state.voted.delete(id);
    post.upvotes = res.upvotes;
    const btn = document.querySelector(`#postList [data-upvote="${id}"]`);
    if (btn) { btn.classList.toggle('voted', res.voted); btn.innerHTML = `${UPVOTE_SVG(res.voted)}<span>${post.upvotes}</span>`; }
    if (state.activePostId === id) updatePostViewHeaderAndActions(post);
  } catch (err) { showToast(err.message || 'vote failed'); }
}

function toggleSave(id) {
  const nowSaved = !state.saved.has(id);
  if (nowSaved) { state.saved.add(id); showToast('saved'); }
  else { state.saved.delete(id); showToast('removed'); }
  localStorage.setItem(SAVED_KEY, JSON.stringify([...state.saved]));

  const row = document.querySelector(`#postList [data-open-post="${id}"]`);
  if (row) {
    if (state.view === 'Saved' && !nowSaved) { row.remove(); if (!document.querySelectorAll('#postList > .entry-row').length) render(); }
    else {
      const btn = row.querySelector(`[data-save="${id}"]`);
      if (btn) { btn.classList.toggle('saved', nowSaved); btn.innerHTML = BOOKMARK_SVG(nowSaved); }
    }
  }
  renderSectionStrip();
  if (state.activePostId === id) { const p = state.posts.find(x => x.id === id); if (p) updatePostViewHeaderAndActions(p); }
}

function promptDeletePost(id) {
  if (!isAdmin(getCurrentUser())) { showToast('admin required'); return; }
  const post = state.posts.find(p => p.id === id); if (!post) return;
  state.pendingDeleteId = id;
  document.getElementById('deleteTargetTitle').textContent = `"${post.title}"`;
  document.getElementById('confirmDeleteBtn').disabled = false;
  document.getElementById('confirmDeleteBtn').textContent = 'delete';
  openModal('deleteModal');
}

document.getElementById('confirmDeleteBtn').onclick = async () => {
  const id = state.pendingDeleteId; if (!id) return;
  const btn = document.getElementById('confirmDeleteBtn');
  btn.disabled = true; btn.textContent = 'deleting…';
  try {
    await Api.deletePost(id);
    closeModal('deleteModal');
    const row = document.querySelector(`#postList [data-open-post="${id}"]`);
    if (row && !state.activePostId) { row.classList.add('is-deleting'); await new Promise(r => setTimeout(r, 200)); }
    state.posts = state.posts.filter(p => p.id !== id);
    state.voted.delete(id); state.saved.delete(id); state.pendingDeleteId = null;
    localStorage.setItem(SAVED_KEY, JSON.stringify([...state.saved]));
    if (state.activePostId === id) { state.feedNeedsRefresh = true; closePostView(false); }
    else render();
    showToast('deleted');
  } catch (err) {
    showToast(err.message || 'delete failed');
    btn.disabled = false; btn.textContent = 'delete';
  }
};

function render() {
  state.feedNeedsRefresh = false;
  const admin = isAdmin(getCurrentUser());
  renderSectionStrip();

  const inGeneral = state.view === GENERAL_CATEGORY && !state.query.trim();
  const inMoments = state.view === MOMENTS_CATEGORY && !state.query.trim();
  const openBtn = document.getElementById('openComposer'), openLabel = document.getElementById('openComposerLabel'), lockPill = document.getElementById('generalLockPill');
  if (inGeneral && !admin) { openBtn.style.display = 'none'; lockPill.style.display = 'inline-block'; }
  else { openBtn.style.display = 'inline-flex'; lockPill.style.display = 'none'; openLabel.textContent = inGeneral ? '+ notice' : inMoments ? '+ moment' : '+ new'; }

  const q = state.query.trim().toLowerCase();
  let filtered = state.posts.filter(p => state.view === 'Saved' ? state.saved.has(p.id) : (state.view === 'All' || p.category === state.view));
  if (state.sort === 'media') filtered = filtered.filter(p => getPostMedia(p).length > 0);
  if (q) filtered = filtered.filter(p => `${p.title} ${p.summary} ${p.body || ''} ${p.author} ${p.category}`.toLowerCase().includes(q));
  filtered.sort((a, b) => (state.sort === 'latest' || inGeneral || inMoments) ? new Date(b.createdAt) - new Date(a.createdAt) : b.upvotes - a.upvotes || new Date(b.createdAt) - new Date(a.createdAt));

  document.getElementById('feedHeading').textContent = q ? `"${state.query}"` : state.view.toLowerCase();
  document.getElementById('clearSearchBtn').classList.toggle('visible', Boolean(q));
  document.getElementById('searchTriggerText').textContent = q ? `"${state.query}"` : 'search';
  document.getElementById('feedMeta').textContent = !state.loaded ? 'loading…' : `${filtered.length} ${filtered.length === 1 ? 'entry' : 'entries'}`;

  const list = document.getElementById('postList');
  if (!filtered.length) {
    list.innerHTML = `<div class="empty-state">${!state.loaded ? 'loading archive…' : q ? `no matches for "${escapeHtml(state.query)}"` : 'empty — publish the first entry'}</div>`;
    return;
  }

  list.innerHTML = filtered.map((post, idx) => {
    const voted = state.voted.has(post.id), saved = state.saved.has(post.id);
    const domainObj = getDomainObj(post.domain || detectDomainFromText(`${post.title} ${post.summary}`, post.url));
    const commentCount = countAllComments(post), canEdit = post.category !== GENERAL_CATEGORY || admin;
    const hasUrl = post.url && /^https?:\/\//i.test(post.url);
    const host = hasUrl ? getHostname(post.url) : '';

    return `
      <article class="entry-row" data-open-post="${post.id}" style="--i:${idx}">
        <div>
          <div class="entry-meta">
            <span class="entry-tag">${escapeHtml(domainObj.label)}</span>
            <span>/${escapeHtml(post.category.toLowerCase())}</span>
            <span>·</span>
            <span class="entry-author">${escapeHtml(post.author)}${renderAdminMark(post.authorRole, post.author)}</span>
            <span>·</span>
            <span data-ts="${post.createdAt}">${timeAgo(post.createdAt)}</span>
            ${post.editedAt ? '<span>(edited)</span>' : ''}
          </div>
          <h2 class="entry-title">${escapeHtml(post.title)}</h2>
          ${post.summary ? `<p class="entry-summary">${escapeHtml(post.summary)}</p>` : ''}
          ${renderMediaCollage(post)}
          <div class="entry-foot">
            <span class="foot-stat">${EYE_SVG} <span data-view-count="${post.id}">${formatViews(post.views)}</span></span>
            <span class="foot-stat">${COMMENT_SVG} <span data-comment-count="${post.id}">${commentCount}</span></span>
            ${hasUrl && host ? `<a class="ext-link" href="${escapeHtml(post.url)}" target="_blank" rel="noopener noreferrer" data-ext-link="true">${escapeHtml(host)} ↗</a>` : ''}
          </div>
        </div>
        <div class="entry-actions">
          <button type="button" class="act-btn ${voted ? 'voted' : ''}" data-upvote="${post.id}" title="Upvote">${UPVOTE_SVG(voted)}<span>${post.upvotes}</span></button>
          <button type="button" class="act-btn ${saved ? 'saved' : ''}" data-save="${post.id}" title="Save">${BOOKMARK_SVG(saved)}</button>
          ${canEdit ? `<button type="button" class="act-btn" data-edit="${post.id}" title="Edit">${EDIT_SVG}</button>` : ''}
          ${admin ? `<button type="button" class="act-btn delete-btn" data-delete="${post.id}" title="Delete">${TRASH_SVG}</button>` : ''}
        </div>
      </article>`;
  }).join('');
}

// ================= SINGLE ENTRY VIEW =================
function updatePostViewHeaderAndActions(post) {
  const admin = isAdmin(getCurrentUser());
  const dom = getDomainObj(post.domain || detectDomainFromText(`${post.title} ${post.summary}`, post.url));
  document.getElementById('ppMeta').innerHTML = `
    <span class="entry-tag">${escapeHtml(dom.label)}</span>
    <span>/${escapeHtml(post.category.toLowerCase())}</span>
    <span>·</span>
    <span class="entry-author">${escapeHtml(post.author)}${renderAdminMark(post.authorRole, post.author)}</span>
    <span>·</span><span data-ts="${post.createdAt}">${timeAgo(post.createdAt)}</span>
    ${post.editedAt ? '<span>(edited)</span>' : ''}
    <span>·</span><span class="foot-stat">${EYE_SVG} ${formatViews(post.views)}</span>`;

  const voted = state.voted.has(post.id), saved = state.saved.has(post.id), canEdit = post.category !== GENERAL_CATEGORY || admin;
  document.getElementById('ppActions').innerHTML = `
    <button type="button" class="pp-btn ${voted ? 'voted' : ''}" id="ppUpvoteBtn">${UPVOTE_SVG(voted)} <span>${post.upvotes}</span></button>
    <button type="button" class="pp-btn ${saved ? 'saved' : ''}" id="ppSaveBtn">${BOOKMARK_SVG(saved)}<span>${saved ? 'saved' : 'save'}</span></button>
    <button type="button" class="pp-btn" id="ppScatterBtn">share</button>
    ${canEdit ? `<button type="button" class="pp-btn" id="ppEditBtn">${EDIT_SVG}<span>edit</span></button>` : ''}
    ${admin ? `<button type="button" class="pp-btn delete-btn" id="ppDeleteBtn">${TRASH_SVG}<span>delete</span></button>` : ''}`;

  document.getElementById('ppUpvoteBtn').onclick = () => toggleUpvote(post.id);
  document.getElementById('ppSaveBtn').onclick = () => toggleSave(post.id);
  document.getElementById('ppScatterBtn').onclick = () => openScatterModal(post.id);
  const eb = document.getElementById('ppEditBtn'); if (eb) eb.onclick = () => openEditComposer(post.id);
  const db = document.getElementById('ppDeleteBtn'); if (db) db.onclick = () => promptDeletePost(post.id);
}

function populatePostViewBody(post) {
  document.getElementById('ppTitle').textContent = post.title;
  document.getElementById('ppBody').textContent = post.body || post.summary;
  const mediaEl = document.getElementById('ppMedia'), items = getPostMedia(post);
  if (items.length) { mediaEl.style.display = 'block'; mediaEl.innerHTML = renderMediaCarousel(post); }
  else { mediaEl.style.display = 'none'; mediaEl.innerHTML = ''; }
  const ext = document.getElementById('ppExtLink');
  if (post.url && /^https?:\/\//i.test(post.url)) {
    ext.href = post.url;
    ext.textContent = `${getHostname(post.url) || 'source'} ↗`;
    ext.style.display = 'inline-flex';
  } else ext.style.display = 'none';
}

function openPostView(postId, instant = false) {
  const post = state.posts.find(p => p.id === postId);
  if (!post || state.isTransitioning) return;
  pauseAllInlineVideos();

  Api.getPost(postId).then(({ post: fresh }) => {
    if (!fresh) return;
    Object.assign(post, fresh);
    const vc = document.querySelector(`[data-view-count="${post.id}"]`);
    if (vc) vc.textContent = formatViews(post.views);
    if (state.activePostId === post.id) { updatePostViewHeaderAndActions(post); renderThreads(post); }
  }).catch(() => {});

  const feedEl = document.getElementById('feedView'), panel = document.getElementById('postView');
  const mountAndReveal = () => {
    state.activePostId = postId; state.replyingToId = null;
    updatePostViewHeaderAndActions(post); populatePostViewBody(post);
    document.getElementById('ppLiveStatus').textContent = `#${post.id}`;
    setInlineError(document.getElementById('commentAuthorError'), ''); syncAllAuthorInputs(); renderThreads(post);
    renderSectionStrip();
    feedEl.style.display = 'none';
    panel.classList.remove('is-visible'); panel.classList.add('is-mounted');
    window.scrollTo({ top: 0, behavior: 'instant' }); history.replaceState(null, '', `#post-${post.id}`);
    requestAnimationFrame(() => requestAnimationFrame(() => { panel.classList.add('is-visible'); state.isTransitioning = false; }));
  };
  if (instant || state.activePostId) { mountAndReveal(); return; }
  state.isTransitioning = true; state.savedScrollY = window.scrollY;
  feedEl.classList.add('is-hidden'); setTimeout(mountAndReveal, 160);
}

function closePostView(instant = false) {
  if (!state.activePostId || state.isTransitioning) return;
  const panel = document.getElementById('postView'), feedEl = document.getElementById('feedView');
  panel.querySelectorAll('video').forEach(v => v.pause());
  if (instant) {
    panel.classList.remove('is-visible', 'is-mounted'); document.getElementById('ppMedia').innerHTML = '';
    state.activePostId = null; state.replyingToId = null; feedEl.classList.remove('is-hidden'); feedEl.style.display = 'block';
    renderSectionStrip(); return;
  }
  state.isTransitioning = true; panel.classList.remove('is-visible');
  setTimeout(() => {
    panel.classList.remove('is-mounted'); document.getElementById('ppMedia').innerHTML = '';
    state.activePostId = null; state.replyingToId = null; history.replaceState(null, '', window.location.pathname);
    if (state.feedNeedsRefresh) render(); else renderSectionStrip();
    feedEl.classList.add('is-hidden'); feedEl.style.display = 'block';
    window.scrollTo({ top: state.savedScrollY || 0, behavior: 'instant' });
    requestAnimationFrame(() => requestAnimationFrame(() => { feedEl.classList.remove('is-hidden'); state.isTransitioning = false; }));
  }, 180);
}

document.getElementById('closePostView').onclick = () => closePostView(false);
document.getElementById('ppMedia').addEventListener('click', (e) => {
  if (e.target.closest('[data-carousel-dir],[data-carousel-goto],video')) return;
  const tile = e.target.closest('[data-lightbox]');
  if (tile) openLightbox(Number(tile.dataset.lightbox), Number(tile.dataset.mediaIndex || 0));
});

// ================= THREADS =================
function renderThreads(post) {
  const admin = isAdmin(getCurrentUser());
  const comments = post.comments || [], total = countAllComments(post);
  const postAuthorNorm = normName(post.author);
  document.getElementById('ppCommentCount').textContent = `(${total})`;
  const feedCounter = document.querySelector(`[data-comment-count="${post.id}"]`);
  if (feedCounter) feedCounter.textContent = total;
  const box = document.getElementById('threadList');
  if (!comments.length) { box.innerHTML = `<div class="mono-muted" style="text-align:center; padding:20px 0;">no notes yet</div>`; return; }

  const renderNode = (item, isReply = false, childCount = 0) => {
    const up = state.upvotedComments.has(item.id);
    const isOp = postAuthorNorm && normName(item.author) === postAuthorNorm;
    const isCollapsed = !isReply && collapsedThreads.has(item.id);
    const pts = item.upvotes ?? 0;

    return `
      <div class="comment-box">
        <div class="avatar ${isReply ? 'small' : ''} ${item.authorRole === 'admin' ? 'is-admin' : ''}">${escapeHtml(getInitials(item.author))}</div>
        <div class="comment-content">
          <div class="comment-head">
            ${!isReply ? `<button type="button" class="collapse-btn" data-collapse-comment="${item.id}" title="${isCollapsed ? 'Expand' : 'Collapse'}">[${isCollapsed ? '+' : '–'}]</button>` : ''}
            <span class="comment-author">${escapeHtml(item.author)}</span>
            ${renderAdminMark(item.authorRole, item.author)}
            ${isOp ? '<span class="op-mark">OP</span>' : ''}
            <span class="mono-muted">${pts} ${pts === 1 ? 'pt' : 'pts'}</span>
            <span class="mono-muted">·</span>
            <span class="mono-muted" data-ts="${item.createdAt}">${timeAgo(item.createdAt)}</span>
            ${isCollapsed ? `<span class="mono-muted">(${childCount})</span>` : ''}
          </div>
          <p class="comment-text">${escapeHtml(item.text)}</p>
          <div class="comment-tools">
            <button type="button" class="mini-act ${up ? 'upvoted' : ''}" data-upvote-comment="${item.id}">${UPVOTE_SVG(up, 11)} <span>${pts}</span></button>
            ${!isReply ? `<button type="button" class="mini-act" data-toggle-reply="${item.id}">reply</button>` : ''}
            ${admin ? `<button type="button" class="mini-act" data-delete-comment="${item.id}">delete</button>` : ''}
          </div>
          ${!isReply && state.replyingToId === item.id ? `<form class="reply-form" data-reply-form="${item.id}"><div class="reply-form-inputs"><input class="reply-author" name="author" required maxlength="32" placeholder="name" /><input class="reply-text" name="text" required maxlength="400" placeholder="reply to ${escapeHtml(item.author)}…" /><button type="submit" class="btn-ink btn-sm">reply</button></div><div class="field-error reply-author-error"></div></form>` : ''}
        </div>
      </div>`;
  };

  box.innerHTML = comments.map(c => {
    const replies = c.replies || [], isCollapsed = collapsedThreads.has(c.id);
    const rHtml = replies.length ? `<div class="replies-wrap">${replies.map(r => renderNode(r, true)).join('')}</div>` : '';
    return `<div class="thread-item ${isCollapsed ? 'collapsed' : ''}">${renderNode(c, false, replies.length)}${rHtml}</div>`;
  }).join('');
  syncAllAuthorInputs();
}

document.getElementById('commentForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const post = state.posts.find(p => p.id === state.activePostId); if (!post) return;
  const user = getCurrentUser(), author = isAdmin(user) ? user.name : document.getElementById('cAuthor').value.trim(), text = document.getElementById('cText').value.trim();
  if (!author || !text) return;
  if (isReservedAuthorName(author)) { setInlineError(document.getElementById('commentAuthorError'), 'That name is reserved'); return; }
  setInlineError(document.getElementById('commentAuthorError'), '');
  try {
    const { comment } = await Api.createComment(post.id, { author, text });
    (post.comments = post.comments || []).unshift(comment);
    document.getElementById('cText').value = '';
    renderThreads(post); showToast('posted');
  } catch (err) { setInlineError(document.getElementById('commentAuthorError'), err.message); }
});

document.getElementById('threadList').addEventListener('click', async (e) => {
  const col = e.target.closest('[data-collapse-comment]');
  if (col) {
    const cid = Number(col.dataset.collapseComment);
    if (collapsedThreads.has(cid)) collapsedThreads.delete(cid); else collapsedThreads.add(cid);
    const p = state.posts.find(x => x.id === state.activePostId); if (p) renderThreads(p); return;
  }
  const rb = e.target.closest('[data-toggle-reply]');
  if (rb) { const cid = Number(rb.dataset.toggleReply); state.replyingToId = state.replyingToId === cid ? null : cid; const p = state.posts.find(x => x.id === state.activePostId); if (p) renderThreads(p); return; }

  const del = e.target.closest('[data-delete-comment]');
  if (del) {
    const cid = Number(del.dataset.deleteComment), post = state.posts.find(x => x.id === state.activePostId);
    if (!post || !window.confirm('Delete this comment?')) return;
    try {
      await Api.deleteComment(cid);
      post.comments = (post.comments || []).filter(c => c.id !== cid).map(c => ({ ...c, replies: (c.replies || []).filter(r => r.id !== cid) }));
      renderThreads(post); showToast('comment deleted');
    } catch (err) { showToast(err.message || 'delete failed'); }
    return;
  }

  const ub = e.target.closest('[data-upvote-comment]');
  if (ub) {
    const cid = Number(ub.dataset.upvoteComment), p = state.posts.find(x => x.id === state.activePostId); if (!p) return;
    try {
      const res = await Api.voteComment(cid);
      if (res.voted) state.upvotedComments.add(cid); else state.upvotedComments.delete(cid);
      for (const c of p.comments || []) for (const item of [c, ...(c.replies || [])]) if (item.id === cid) item.upvotes = res.upvotes;
      renderThreads(p);
    } catch (err) { showToast(err.message || 'vote failed'); }
  }
});

document.getElementById('threadList').addEventListener('submit', async (e) => {
  const form = e.target.closest('[data-reply-form]'); if (!form) return;
  e.preventDefault();
  const post = state.posts.find(p => p.id === state.activePostId), parentId = Number(form.dataset.replyForm);
  const parent = post && (post.comments || []).find(c => c.id === parentId);
  if (!parent) return;
  const user = getCurrentUser(), author = isAdmin(user) ? user.name : form.elements.author.value.trim(), text = form.elements.text.value.trim();
  if (isReservedAuthorName(author)) { setInlineError(form.querySelector('.reply-author-error'), 'That name is reserved'); return; }
  try {
    const { comment } = await Api.createComment(post.id, { author, text, parentId });
    (parent.replies = parent.replies || []).push(comment);
    state.replyingToId = null; renderThreads(post); showToast('replied');
  } catch (err) { setInlineError(form.querySelector('.reply-author-error'), err.message); }
});

// ================= COMPOSER & MEDIA UPLOAD =================
function renderDomainChips() {
  const admin = isAdmin(getCurrentUser());
  document.getElementById('domainChips').innerHTML = DOMAINS.filter(d => d.id !== 'general' || admin).map(d =>
    `<button type="button" class="chip-btn ${state.selectedDomain === d.id ? 'selected' : ''}" data-domain="${d.id}">${escapeHtml(d.label)}</button>`).join('');
}

function updateComposerMeta() {
  const title = document.getElementById('fTitle').value, summary = document.getElementById('fSummary').value, url = document.getElementById('fUrl').value.trim();
  if (!state.manualDomainOverride) { state.selectedDomain = detectDomainFromText(`${title} ${summary}`, url); renderDomainChips(); }
  const dom = getDomainObj(state.selectedDomain), cat = document.getElementById('fCategory');
  if (!state.manualSectionOverride && dom.section && (dom.section !== GENERAL_CATEGORY || isAdmin(getCurrentUser()))) cat.value = dom.section;
  document.getElementById('healthCautionNote').classList.toggle('visible', dom.id === 'medical');
  document.getElementById('smartUrlIcon').innerHTML = LINK_SVG;
  document.getElementById('domainAutoHint').textContent = `→ /${cat.value.toLowerCase()}`;
  const host = url ? getHostname(url) : '';
  document.getElementById('liveDetectedBadges').innerHTML = `<span class="entry-tag">${escapeHtml(dom.label)}</span>${host ? `<span class="mono-muted">${escapeHtml(host)}</span>` : ''}`;
}

document.getElementById('domainChips').addEventListener('click', (e) => {
  const chip = e.target.closest('[data-domain]'); if (!chip) return;
  state.selectedDomain = chip.dataset.domain; state.manualDomainOverride = true; state.manualSectionOverride = false;
  renderDomainChips(); updateComposerMeta();
});
document.getElementById('fCategory').addEventListener('change', () => { state.manualSectionOverride = true; document.getElementById('domainAutoHint').textContent = `→ /${document.getElementById('fCategory').value.toLowerCase()}`; });
['fTitle', 'fSummary', 'fUrl'].forEach(id => document.getElementById(id).addEventListener('input', updateComposerMeta));
document.getElementById('fAuthor').addEventListener('input', () => setInlineError(document.getElementById('composerAuthorError'), ''));
document.getElementById('cAuthor').addEventListener('input', () => setInlineError(document.getElementById('commentAuthorError'), ''));

const fileInput = document.getElementById('fMedia'), mediaError = document.getElementById('mediaError');
const previewGrid = document.getElementById('uploadPreviewGrid'), mediaHeader = document.getElementById('mediaOrderHeader');

function moveMediaItem(fromIdx, toIdx) {
  if (fromIdx === toIdx || toIdx < 0 || toIdx >= state.pendingMedia.length) return;
  const [moved] = state.pendingMedia.splice(fromIdx, 1);
  state.pendingMedia.splice(toIdx, 0, moved);
  renderUploadPreviews();
}

function renderUploadPreviews() {
  const count = state.pendingMedia.length;
  mediaHeader.style.display = count ? 'flex' : 'none';
  document.getElementById('mediaCountLabel').textContent = `media (${count}/${MAX_MEDIA_ITEMS})`;
  if (!count) { previewGrid.classList.remove('active'); previewGrid.innerHTML = ''; return; }
  previewGrid.classList.add('active');
  previewGrid.innerHTML = state.pendingMedia.map((m, i) => `
    <div class="preview-thumb" draggable="true" data-media-idx="${i}">
      ${m.type === 'video' ? `<video src="${escapeHtml(m.url)}" muted></video>` : `<img src="${escapeHtml(m.url)}" alt="Slide ${i + 1}" />`}
      <span class="preview-order-badge">${i + 1}</span>
      <button type="button" class="preview-remove" data-remove-media="${i}" title="Remove">×</button>
      <div class="preview-reorder-bar">
        <button type="button" class="preview-move-btn" data-move-media="${i}" data-dir="-1" ${i === 0 ? 'disabled' : ''}>‹</button>
        <button type="button" class="preview-move-btn" data-move-media="${i}" data-dir="1" ${i === count - 1 ? 'disabled' : ''}>›</button>
      </div>
    </div>`).join('');
}

previewGrid.addEventListener('click', (e) => {
  const rm = e.target.closest('[data-remove-media]');
  if (rm) { state.pendingMedia.splice(Number(rm.dataset.removeMedia), 1); renderUploadPreviews(); return; }
  const mv = e.target.closest('[data-move-media]');
  if (mv) { const i = Number(mv.dataset.moveMedia); moveMediaItem(i, i + Number(mv.dataset.dir)); }
});
previewGrid.addEventListener('dragstart', (e) => { const t = e.target.closest('.preview-thumb'); if (!t) return; state.dragMediaIndex = Number(t.dataset.mediaIdx); t.classList.add('dragging'); });
previewGrid.addEventListener('dragend', (e) => { const t = e.target.closest('.preview-thumb'); if (t) t.classList.remove('dragging'); previewGrid.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over')); state.dragMediaIndex = null; });
previewGrid.addEventListener('dragover', (e) => { e.preventDefault(); const t = e.target.closest('.preview-thumb'); if (t && state.dragMediaIndex !== null) { previewGrid.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over')); t.classList.add('drag-over'); } });
previewGrid.addEventListener('drop', (e) => {
  e.preventDefault();
  const t = e.target.closest('.preview-thumb');
  if (t && state.dragMediaIndex !== null) { moveMediaItem(state.dragMediaIndex, Number(t.dataset.mediaIdx)); state.dragMediaIndex = null; }
});

function handleFiles(fileList) {
  setInlineError(mediaError, '');
  for (const file of Array.from(fileList || [])) {
    if (state.pendingMedia.length >= MAX_MEDIA_ITEMS) { setInlineError(mediaError, `Max ${MAX_MEDIA_ITEMS} media items per entry.`); break; }
    const isImg = file.type.startsWith('image/'), isVid = file.type.startsWith('video/');
    if (!isImg && !isVid) { setInlineError(mediaError, 'Only image or video files are supported.'); continue; }
    if (file.size > MAX_FILE_BYTES) { setInlineError(mediaError, `${file.name} (${formatBytes(file.size)}) exceeds the 50 MB limit.`); continue; }
    state.pendingMedia.push({ file, url: URL.createObjectURL(file), type: isVid ? 'video' : 'image' });
  }
  fileInput.value = ''; renderUploadPreviews();
}

document.getElementById('triggerMediaBtn').onclick = () => fileInput.click();
fileInput.onchange = (e) => handleFiles(e.target.files);
document.getElementById('composerDropArea').addEventListener('dragover', (e) => e.preventDefault());
document.getElementById('composerDropArea').addEventListener('drop', (e) => { if (state.dragMediaIndex !== null) return; e.preventDefault(); handleFiles(e.dataTransfer.files); });

function resetComposer() {
  state.editingPostId = null; state.pendingMedia = [];
  state.selectedDomain = 'random'; state.manualDomainOverride = false; state.manualSectionOverride = false;
  document.getElementById('postForm').reset(); syncGeneralCategoryOption();
  document.getElementById('fCategory').value = 'Random';
  document.getElementById('composerTitle').textContent = 'new entry';
  document.getElementById('composerSubmitBtn').textContent = 'publish';
  document.getElementById('composerSubmitBtn').disabled = false;
  fileInput.value = ''; setInlineError(mediaError, ''); setInlineError(document.getElementById('composerAuthorError'), '');
  renderUploadPreviews(); renderDomainChips(); syncAllAuthorInputs(); updateComposerMeta();
}

function openEditComposer(postId) {
  const post = state.posts.find(p => p.id === postId); if (!post) return;
  if (post.category === GENERAL_CATEGORY && !isAdmin(getCurrentUser())) { showToast('admin required'); return; }
  resetComposer();
  state.editingPostId = post.id; state.selectedDomain = post.domain || detectDomainFromText(`${post.title} ${post.summary}`, post.url);
  state.manualDomainOverride = true; state.manualSectionOverride = true;
  state.pendingMedia = getPostMedia(post).map(m => ({ type: m.type, url: m.url }));
  document.getElementById('composerTitle').textContent = 'edit entry';
  document.getElementById('composerSubmitBtn').textContent = 'save';
  document.getElementById('fTitle').value = post.title || ''; document.getElementById('fSummary').value = post.body || post.summary || '';
  document.getElementById('fUrl').value = post.url || '';
  document.getElementById('fCategory').value = [GENERAL_CATEGORY, MOMENTS_CATEGORY, ...COLLECTIONS].includes(post.category) ? post.category : 'Random';
  const user = getCurrentUser(), aIn = document.getElementById('fAuthor');
  if (isAdmin(user)) syncAuthorField(aIn); else { aIn.readOnly = false; aIn.classList.remove('admin-locked'); aIn.value = post.author || ''; }
  renderUploadPreviews(); renderDomainChips(); updateComposerMeta();
  openModal('composerModal'); setTimeout(() => document.getElementById('fTitle').focus(), 40);
}

// ================= MODALS, LIGHTBOX & EVENTS =================
const openModal = (id) => document.getElementById(id).classList.add('open');
const closeModal = (id) => document.getElementById(id).classList.remove('open');

function openScatterModal(id) {
  const post = state.posts.find(p => p.id === id); if (!post) return;
  state.scatterPostId = id;
  const url = `${window.location.origin}${window.location.pathname}#post-${id}`;
  document.getElementById('scatterPreview').innerHTML = `<div class="share-top"><span>/${escapeHtml(post.category.toLowerCase())}</span><span>▲ ${post.upvotes}</span></div><div class="share-title">${escapeHtml(post.title)}</div><div class="mono-muted">by ${escapeHtml(post.author)}</div>`;
  document.getElementById('scatterUrlInput').value = url; openModal('scatterModal');
}

document.getElementById('copyScatterUrl').onclick = () => { navigator.clipboard?.writeText(document.getElementById('scatterUrlInput').value).catch(() => {}); showToast('link copied'); closeModal('scatterModal'); };
document.getElementById('copyScatterQuote').onclick = () => { const p = state.posts.find(x => x.id === state.scatterPostId); if (p) navigator.clipboard?.writeText(`"${p.title}" — ${p.author} (${document.getElementById('scatterUrlInput').value})`).catch(() => {}); showToast('citation copied'); closeModal('scatterModal'); };

document.getElementById('openComposer').onclick = () => {
  resetComposer();
  if (state.view === GENERAL_CATEGORY && isAdmin(getCurrentUser())) {
    state.selectedDomain = 'general'; state.manualDomainOverride = true; state.manualSectionOverride = true;
    document.getElementById('fCategory').value = GENERAL_CATEGORY; document.getElementById('composerTitle').textContent = 'new notice';
  } else if (state.view === MOMENTS_CATEGORY) {
    state.selectedDomain = 'moments'; state.manualDomainOverride = true; state.manualSectionOverride = true;
    document.getElementById('fCategory').value = MOMENTS_CATEGORY; document.getElementById('composerTitle').textContent = 'new moment';
  }
  renderDomainChips(); updateComposerMeta();
  openModal('composerModal'); setTimeout(() => document.getElementById('fTitle').focus(), 40);
};

document.getElementById('postForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const user = getCurrentUser(), cat = document.getElementById('fCategory').value, errEl = document.getElementById('composerAuthorError');
  const submitBtn = document.getElementById('composerSubmitBtn');
  if (cat === GENERAL_CATEGORY && !isAdmin(user)) { setInlineError(errEl, 'Only administrators may publish in Notices'); return; }
  const author = isAdmin(user) ? user.name : document.getElementById('fAuthor').value.trim();
  if (isReservedAuthorName(author)) { setInlineError(errEl, 'That name is reserved (sign in as Admin)'); return; }
  setInlineError(errEl, '');

  const prevLabel = submitBtn.textContent;
  submitBtn.disabled = true; submitBtn.textContent = 'saving…';

  try {
    const newItems = state.pendingMedia.filter(m => m.file);
    let uploaded = [];
    if (newItems.length) {
      submitBtn.textContent = 'uploading…';
      uploaded = await Api.uploadFiles(newItems.map(m => m.file));
    }
    let upIdx = 0;
    const finalMedia = state.pendingMedia.map(m => m.file ? uploaded[upIdx++] : { type: m.type, url: m.url }).filter(Boolean);

    const existing = state.editingPostId ? state.posts.find(p => p.id === state.editingPostId) : null;
    const payload = {
      title: document.getElementById('fTitle').value.trim(),
      body: document.getElementById('fSummary').value.trim(),
      url: document.getElementById('fUrl').value.trim(),
      category: cat, domain: state.selectedDomain, tone: (existing && existing.tone) || 'slate', author, media: finalMedia
    };

    if (state.editingPostId) {
      const { post } = await Api.updatePost(state.editingPostId, payload);
      const idx = state.posts.findIndex(p => p.id === post.id);
      if (idx !== -1) state.posts[idx] = post;
      resetComposer(); closeModal('composerModal');
      if (state.activePostId === post.id) { updatePostViewHeaderAndActions(post); populatePostViewBody(post); state.feedNeedsRefresh = true; }
      else render();
      showToast('updated');
      return;
    }

    const { post } = await Api.createPost(payload);
    if (state.activePostId) closePostView(true);
    state.posts.unshift(post); state.voted.add(post.id);
    resetComposer(); closeModal('composerModal'); render();
    showToast(`published to /${cat.toLowerCase()}`);
  } catch (err) {
    setInlineError(errEl, err.message);
    submitBtn.disabled = false; submitBtn.textContent = prevLabel;
  }
});

document.getElementById('logoBtn').addEventListener('click', (e) => {
  e.preventDefault(); const l = e.currentTarget; l.classList.add('pulse'); setTimeout(() => l.classList.remove('pulse'), 180);
  if (state.activePostId) closePostView(false);
  state.view = 'All'; state.query = ''; document.getElementById('searchInput').value = ''; render();
});
document.getElementById('sectionStrip').addEventListener('click', (e) => {
  const b = e.target.closest('[data-view]'); if (!b) return;
  if (state.activePostId) closePostView(true);
  state.view = b.dataset.view; render();
});
document.getElementById('sortTabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-sort]'); if (!b) return;
  state.sort = b.dataset.sort; document.querySelectorAll('.sort-btn').forEach(x => x.classList.toggle('active', x === b)); render();
});

document.getElementById('postList').addEventListener('click', (e) => {
  if (e.target.closest('[data-ext-link]')) return;
  const videoTile = e.target.closest('[data-inline-video]');
  if (videoTile) {
    e.stopPropagation();
    const video = videoTile.querySelector('video');
    if (video && !videoTile.classList.contains('playing')) {
      pauseAllInlineVideos(video); video.controls = true; videoTile.classList.add('playing'); video.play().catch(() => {});
      video.addEventListener('ended', () => { videoTile.classList.remove('playing'); video.controls = false; }, { once: true });
    }
    return;
  }
  const up = e.target.closest('[data-upvote]'); if (up) { e.stopPropagation(); toggleUpvote(Number(up.dataset.upvote)); return; }
  const sv = e.target.closest('[data-save]'); if (sv) { e.stopPropagation(); toggleSave(Number(sv.dataset.save)); return; }
  const ed = e.target.closest('[data-edit]'); if (ed) { e.stopPropagation(); openEditComposer(Number(ed.dataset.edit)); return; }
  const del = e.target.closest('[data-delete]'); if (del) { e.stopPropagation(); promptDeletePost(Number(del.dataset.delete)); return; }
  const card = e.target.closest('[data-open-post]'); if (card) openPostView(Number(card.dataset.openPost));
});

document.getElementById('openSearch').onclick = () => { const i = document.getElementById('searchInput'); i.value = state.query; openModal('searchModal'); setTimeout(() => { i.focus(); i.select(); }, 40); };
document.getElementById('searchForm').addEventListener('submit', (e) => { e.preventDefault(); if (state.activePostId) closePostView(true); state.query = document.getElementById('searchInput').value.trim(); state.view = 'All'; closeModal('searchModal'); render(); });
document.getElementById('clearSearchBtn').onclick = () => { state.query = ''; document.getElementById('searchInput').value = ''; render(); };
document.querySelectorAll('[data-close]').forEach(el => { el.onclick = () => closeModal(el.dataset.close); });
document.querySelectorAll('.modal-backdrop').forEach(bg => bg.addEventListener('click', (e) => { if (e.target === bg) closeModal(bg.id); }));

// Lightbox
let lbTimer;
function renderLightboxFrame() {
  const post = state.posts.find(p => p.id === state.lightboxPostId), items = post ? getPostMedia(post) : [];
  if (!items.length) return;
  const idx = ((state.lightboxIndex % items.length) + items.length) % items.length; state.lightboxIndex = idx;
  const cur = items[idx];
  document.getElementById('lightboxMedia').innerHTML = cur.type === 'video' ? `<video src="${escapeHtml(cur.url)}" controls autoplay playsinline></video>` : `<img src="${escapeHtml(cur.url)}" alt="${escapeHtml(post.title)}" />`;
  document.getElementById('lightboxTitle').textContent = post.title;
  document.getElementById('lightboxSub').textContent = `/${post.category.toLowerCase()} · ${post.author} · ${timeAgo(post.createdAt)}`;
  const multi = items.length > 1;
  document.getElementById('lbPrev').classList.toggle('visible', multi); document.getElementById('lbNext').classList.toggle('visible', multi);
  const c = document.getElementById('lbCounter'); c.style.display = multi ? 'inline-block' : 'none'; c.textContent = `${idx + 1}/${items.length}`;
}
function openLightbox(postId, index = 0) { const p = state.posts.find(x => x.id === postId); if (!p || !getPostMedia(p).length) return; clearTimeout(lbTimer); state.lightboxPostId = postId; state.lightboxIndex = index; renderLightboxFrame(); document.getElementById('lightbox').classList.add('open'); }
function closeLightbox() { const lb = document.getElementById('lightbox'); lb.querySelector('video')?.pause(); lb.classList.remove('open'); state.lightboxPostId = null; clearTimeout(lbTimer); lbTimer = setTimeout(() => { if (!lb.classList.contains('open')) document.getElementById('lightboxMedia').innerHTML = ''; }, 220); }
document.getElementById('lbPrev').onclick = (e) => { e.stopPropagation(); state.lightboxIndex--; renderLightboxFrame(); };
document.getElementById('lbNext').onclick = (e) => { e.stopPropagation(); state.lightboxIndex++; renderLightboxFrame(); };
document.getElementById('closeLightbox').onclick = closeLightbox;
document.getElementById('lightbox').addEventListener('click', (e) => { if (e.target.id === 'lightbox') closeLightbox(); });

document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); document.getElementById('openSearch').click(); }
  else if (document.getElementById('lightbox').classList.contains('open')) {
    if (e.key === 'Escape') closeLightbox(); else if (e.key === 'ArrowLeft') { state.lightboxIndex--; renderLightboxFrame(); } else if (e.key === 'ArrowRight') { state.lightboxIndex++; renderLightboxFrame(); }
  } else if (e.key === 'Escape') {
    for (const id of ['deleteModal', 'adminModal', 'scatterModal', 'searchModal', 'composerModal']) { if (document.getElementById(id).classList.contains('open')) { closeModal(id); return; } }
    if (state.activePostId) closePostView(false);
  }
});

// Theme
const SUN_ICON = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2"/></svg>';
const MOON_ICON = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z"/></svg>';
const applyTheme = (t) => { document.documentElement.setAttribute('data-theme', t); document.getElementById('themeLabel').textContent = t === 'dark' ? 'light' : 'dark'; document.getElementById('themeIcon').innerHTML = t === 'dark' ? SUN_ICON : MOON_ICON; localStorage.setItem('canopy_theme', t); };
applyTheme(localStorage.getItem('canopy_theme') || 'light');
document.getElementById('themeToggle').onclick = () => applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');

setInterval(() => document.querySelectorAll('[data-ts]').forEach(el => { el.textContent = timeAgo(el.dataset.ts); }), 30000);

bootstrapApp();