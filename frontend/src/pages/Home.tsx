import { categoryLabel } from '../lib/category-label';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Menu,
  Search,
  SearchX,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  WifiOff,
} from 'lucide-react';
import type { Tool } from '../lib/api';
import { getFavorites, getRecent, pushRecent, toggleFavorite } from '../lib/storage';
import Sidebar, { type LibraryView } from '../components/Sidebar';
import ToolCard from '../components/ToolCard';
import { pushToast } from '../lib/toast';
import { useI18n } from '../lib/i18n';

type SortKey = 'weight' | 'updated' | 'title' | 'category';

export default function Home({
  tools,
  loading,
  error,
  admin,
  onReload,
  onOpenTool,
  onAdmin,
  onNavigate,
  headerControls,
}: {
  tools: Tool[];
  loading: boolean;
  error: string | null;
  admin: boolean;
  onReload: () => void;
  onOpenTool: (tool: Tool) => void;
  onAdmin: () => void;
  onNavigate: (path: string) => void;
  headerControls?: ReactNode;
}) {
  const { t, language } = useI18n();
  const locale = language === 'en' ? 'en-US' : 'zh-CN';
  const [view, setView] = useState<LibraryView>('all');
  const [category, setCategory] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('weight');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [favorites, setFavorites] = useState<string[]>(() => getFavorites());
  const [recent, setRecent] = useState(() => getRecent());
  const libraryRef = useRef<HTMLElement>(null);

  useEffect(() => {
    setFavorites(getFavorites());
    setRecent(getRecent());
  }, [tools.length]);

  const categories = useMemo(() => {
    const map = new Map<string, number>();
    tools.forEach((tool) => map.set(tool.category, (map.get(tool.category) || 0) + 1));
    return [...map.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, locale));
  }, [tools, locale]);

  const recentTools = useMemo(
    () => recent.map((entry) => tools.find((tool) => String(tool.id) === entry.id)).filter(Boolean) as Tool[],
    [recent, tools],
  );

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    let list = tools;
    if (view === 'favorites') list = list.filter((tool) => favorites.includes(String(tool.id)));
    if (view === 'recent') list = recentTools;
    if (category) list = list.filter((tool) => tool.category === category);
    if (term) {
      list = list.filter((tool) =>
        [tool.title, tool.description, tool.category, ...(tool.tags || [])]
          .join(' ')
          .toLowerCase()
          .includes(term),
      );
    }
    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sort === 'weight') return Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) || a.title.localeCompare(b.title, locale) || String(a.id).localeCompare(String(b.id));
      if (sort === 'title') return a.title.localeCompare(b.title, locale);
      if (sort === 'category')
        return a.category.localeCompare(b.category, locale) || a.title.localeCompare(b.title, locale);
      const at = a.updated_at ? Date.parse(a.updated_at) : 0;
      const bt = b.updated_at ? Date.parse(b.updated_at) : 0;
      return (Number.isNaN(bt) ? 0 : bt) - (Number.isNaN(at) ? 0 : at);
    });
    return sorted;
  }, [tools, view, favorites, category, query, sort, recentTools, locale]);

  const heading =
    view === 'favorites' ? t('我的收藏') : view === 'recent' ? t('最近使用') : category ? categoryLabel(category, t) : t('全部工具');
  const subtitle =
    view === 'favorites'
      ? t('常用工具置顶收藏，跨设备保存在本机浏览器。')
      : view === 'recent'
        ? t('最近打开过的工具，最多保留 8 条记录。')
        : category
          ? t('已按「{category}」筛选', { category: categoryLabel(category, t) })
          : t('统一收录工程计算、校核与交付工具，打开即用。');

  const filtersActive = Boolean(query || category) || view !== 'all';

  function handleFavorite(tool: Tool) {
    const nowOn = toggleFavorite(String(tool.id));
    setFavorites(getFavorites());
    pushToast(t(nowOn ? '已收藏「{title}」' : '已取消收藏「{title}」', { title: tool.title }), 'info');
  }

  function openTool(tool: Tool) {
    pushRecent(String(tool.id));
    setRecent(getRecent());
    onOpenTool(tool);
  }

  function resetFilters() {
    setQuery('');
    setCategory(null);
    setView('all');
  }

  function focusSearch() {
    const input = document.querySelector<HTMLInputElement>('.sidebar__search input');
    input?.focus();
    setMobileOpen(true);
  }

  return (
    <div className="shell">
      <Sidebar
        tools={tools}
        categories={categories}
        view={view}
        category={category}
        query={query}
        favoriteCount={favorites.filter((id) => tools.some((tool) => String(tool.id) === id)).length}
        recentCount={recentTools.length}
        admin={admin}
        mobileOpen={mobileOpen}
        onView={(next) => {
          setView(next);
          setMobileOpen(false);
        }}
        onCategory={(next) => {
          setCategory(next);
          setMobileOpen(false);
          if (next) setView('all');
        }}
        onQuery={setQuery}
        onClose={() => setMobileOpen(false)}
        onAdmin={onAdmin}
      />

      <div className="shell__main">
        <header className="topbar topbar--workspace">
          <div className="topbar__left">
            <button
              type="button"
              className="icon-btn topbar__menu"
              onClick={() => setMobileOpen(true)}
              aria-label={t('打开导航')}
              aria-expanded={mobileOpen}
            >
              <Menu size={18} />
            </button>
            <nav className="crumbs" aria-label={t('面包屑')}>
              <button type="button" onClick={() => onNavigate('/')}>
                {t('工作台')}
              </button>
              <span aria-hidden="true">/</span>
              <strong>{heading}</strong>
            </nav>
          </div>
          <div className="topbar__right">
            <button type="button" className="icon-btn topbar__find" onClick={focusSearch} aria-label={t('搜索工具')}>
              <Search size={16} />
            </button>
            <span className="env-badge">
              <span className="pulse-dot" aria-hidden="true" />
              {t('内部网络')}
            </span>
            <button type="button" className="ghost-btn ghost-btn--sm" onClick={onAdmin}>
              <ShieldCheck size={14} />
              {t(admin ? '控制台' : '管理')}
            </button>
            {headerControls}
          </div>
        </header>

        <main className="page">
          <section className="hero" aria-labelledby="hero-title">
            <div className="hero__mesh" aria-hidden="true" />
            <div className="hero__art" aria-hidden="true">
              <svg viewBox="0 0 520 340" preserveAspectRatio="xMidYMid slice">
                <defs>
                  <linearGradient id="hero-line" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.85" />
                    <stop offset="60%" stopColor="#6366f1" stopOpacity="0.55" />
                    <stop offset="100%" stopColor="#6366f1" stopOpacity="0" />
                  </linearGradient>
                  <radialGradient id="hero-glow" cx="70%" cy="40%" r="55%">
                    <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.18" />
                    <stop offset="100%" stopColor="#22d3ee" stopOpacity="0" />
                  </radialGradient>
                </defs>
                <rect width="520" height="340" fill="url(#hero-glow)" />
                <g className="hero__traces" stroke="url(#hero-line)">
                  <path d="M0 250h96l38-38h84l30 30h92l42-42h138" />
                  <path d="M0 150h60l30 30h70l24-24h96l28 28h70l36-36h106" />
                  <path d="M0 292h140l28-28h70l26 26h100l30-30h126" />
                  <path d="M420 0v70l-30 26v54l28 26v12" />
                  <path d="M330 0v44l-26 24v40" />
                </g>
                <g className="hero__nodes">
                  {[
                    [218, 242, 3],
                    [342, 212, 2.4],
                    [284, 154, 2.4],
                    [456, 148, 2.4],
                    [430, 96, 2.2],
                    [150, 264, 2.2],
                  ].map(([cx, cy, r], i) => (
                    <circle key={i} cx={cx} cy={cy} r={r} />
                  ))}
                </g>
                <g className="hero__reticle">
                  <rect x="392" y="128" width="76" height="76" rx="12" />
                  <rect x="404" y="140" width="52" height="52" rx="6" />
                  <path d="M430 128v-16M430 204v16M392 166h-16M468 166h16" />
                </g>
              </svg>
            </div>

            <div className="hero__copy">
              <p className="eyebrow">
                <Sparkles size={13} /> INTERNAL ENGINEERING PLATFORM · CTS
              </p>
              <h1 id="hero-title">
                <span className="hero__title-cn">{t('CTS 工作台')}</span>
                <em>ENGINEERING WORKSPACE</em>
              </h1>
              <p className="hero__lede">
                {t('面向工程团队的内部工具中枢。计算、校核与交付工具统一收纳，浏览器内直接运行，无需安装。')}
              </p>
              <div className="hero__actions">
                <button
                  type="button"
                  className="primary-btn"
                  onClick={() => libraryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                >
                  {t('浏览工具库')} <ArrowRight size={15} />
                </button>
                <button type="button" className="ghost-btn" onClick={onAdmin}>
                  <ShieldCheck size={15} /> {t('管理控制台')}
                </button>
              </div>
              <dl className="hero__facts">
                <div>
                  <dt>{t('在线工具')}</dt>
                  <dd>{loading ? '—' : tools.length}</dd>
                </div>
                <div>
                  <dt>{t('专业分类')}</dt>
                  <dd>{loading ? '—' : categories.length}</dd>
                </div>
                <div>
                  <dt>{t('受控访问')}</dt>
                  <dd>{loading ? '—' : tools.filter((tool) => tool.protected).length}</dd>
                </div>
              </dl>
            </div>
          </section>


          <section className="library" ref={libraryRef} aria-labelledby="library-title">
            <div className="library__head">
              <div>
                <h2 id="library-title">{heading}</h2>
                <p>{subtitle}</p>
              </div>
              <div className="library__controls">
                <label className="select-wrap">
                  <SlidersHorizontal size={14} aria-hidden="true" />
                  <span className="sr-only">{t('排序方式')}</span>
                  <select value={sort} onChange={(event) => setSort(event.target.value as SortKey)}>
                    <option value="weight">{t('排序权重')}</option>
                    <option value="updated">{t('最近更新')}</option>
                    <option value="title">{t('按名称')}</option>
                    <option value="category">{t('按分类')}</option>
                  </select>
                </label>
              </div>
            </div>

            <div className="chips" role="group" aria-label={t('按分类筛选')}>
              <button
                type="button"
                className={`chip${!category ? ' is-active' : ''}`}
                aria-pressed={!category}
                onClick={() => setCategory(null)}
              >
                {t('全部')} <span>{tools.length}</span>
              </button>
              {categories.map((cat) => (
                <button
                  type="button"
                  key={categoryLabel(cat.name, t)}
                  className={`chip${category === cat.name ? ' is-active' : ''}`}
                  aria-pressed={category === cat.name}
                  onClick={() => setCategory(category === cat.name ? null : cat.name)}
                >
                  {categoryLabel(cat.name, t)} <span>{cat.count}</span>
                </button>
              ))}
            </div>

            {error ? (
              <div className="state state--error" role="alert">
                <WifiOff size={26} />
                <h3>{t('暂时无法加载工具列表')}</h3>
                <p>{error}</p>
                <button type="button" className="ghost-btn" onClick={onReload}>
                  {t('重新加载')}
                </button>
              </div>
            ) : loading ? (
              <div className="tool-grid" aria-busy="true" aria-label={t('正在加载工具')}>
                {Array.from({ length: 6 }).map((_, i) => (
                  <div className="tool-skeleton" key={i} aria-hidden="true">
                    <div className="tool-skeleton__art" />
                    <div className="tool-skeleton__line" />
                    <div className="tool-skeleton__line tool-skeleton__line--short" />
                  </div>
                ))}
              </div>
            ) : filtered.length === 0 ? (
              <div className="state">
                {view === 'favorites' ? (
                  <Star size={26} />
                ) : view === 'recent' ? (
                  <SearchX size={26} />
                ) : (
                  <SearchX size={26} />
                )}
                <h3>
                  {t(view === 'favorites'
                    ? '还没有收藏任何工具'
                    : view === 'recent'
                      ? '还没有使用记录'
                      : tools.length === 0
                        ? '工具库还是空的'
                        : '没有找到匹配的工具')}
                </h3>
                <p>
                  {t(view === 'favorites'
                    ? '在工具卡片右上角点击星标，即可固定到「我的收藏」。'
                    : view === 'recent'
                      ? '打开任意工具后，它会出现在这里，便于快速回到上次的工作。'
                      : tools.length === 0
                        ? '管理员上传第一个 HTML 工具后，它会立即出现在这里。'
                        : '试试更换关键词，或清空分类筛选后再看一次。')}
                </p>
                {filtersActive ? (
                  <button type="button" className="ghost-btn" onClick={resetFilters}>
                    {t('清除筛选')}
                  </button>
                ) : admin ? (
                  <button type="button" className="primary-btn" onClick={onAdmin}>
                    {t('去上传工具')} <ArrowUpRight size={15} />
                  </button>
                ) : null}
              </div>
            ) : (
              <>
                <p className="library__count" aria-live="polite">
                  {t('共 {count} 个工具', { count: filtered.length })}
                </p>
                <div className="tool-grid">
                  {filtered.map((tool, index) => (
                    <ToolCard
                      key={String(tool.id)}
                      tool={tool}
                      index={index}
                      favorite={favorites.includes(String(tool.id))}
                      onToggleFavorite={handleFavorite}
                      onOpen={openTool}
                    />
                  ))}
                </div>
              </>
            )}
          </section>

          <footer className="page__foot">
            <span>{t('CTS 工作台 · 工程工具中枢')}</span>
            <span>{t('工具内容由管理员维护，运行于隔离沙箱')}</span>
          </footer>
        </main>
      </div>
    </div>
  );
}
