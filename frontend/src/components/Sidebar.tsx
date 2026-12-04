import { categoryLabel } from '../lib/category-label';
import { useEffect, useRef } from 'react';
import { Clock, LayoutGrid, Search, ShieldCheck, Star, X } from 'lucide-react';
import type { Tool } from '../lib/api';
import { useI18n } from '../lib/i18n';

export type LibraryView = 'all' | 'favorites' | 'recent';

type Props = {
  tools: Tool[];
  categories: { name: string; count: number }[];
  view: LibraryView;
  category: string | null;
  query: string;
  favoriteCount: number;
  recentCount: number;
  admin: boolean;
  mobileOpen: boolean;
  onView: (view: LibraryView) => void;
  onCategory: (category: string | null) => void;
  onQuery: (query: string) => void;
  onClose: () => void;
  onAdmin: () => void;
};

export default function Sidebar({
  tools,
  categories,
  view,
  category,
  query,
  favoriteCount,
  recentCount,
  admin,
  mobileOpen,
  onView,
  onCategory,
  onQuery,
  onClose,
  onAdmin,
}: Props) {
  const { t } = useI18n();
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <div
        className={`sidebar-scrim${mobileOpen ? ' is-open' : ''}`}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className={`sidebar${mobileOpen ? ' is-open' : ''}`} aria-label={t('工具库导航')}>
        <div className="sidebar__brand">
          <span className="brandmark" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          <div className="sidebar__brandtext">
            <strong>{t('CTS 工作台')}</strong>
            <span>ENGINEERING WORKSPACE</span>
          </div>
          <button type="button" className="icon-btn sidebar__close" onClick={onClose} aria-label={t('关闭导航')}>
            <X size={16} />
          </button>
        </div>

        <div className="sidebar__search">
          <Search size={15} strokeWidth={1.8} aria-hidden="true" />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(event) => onQuery(event.target.value)}
            placeholder={t('搜索工具、分类或标签')}
            aria-label={t('搜索工具')}
            spellCheck={false}
          />
          {query ? (
            <button type="button" className="sidebar__searchclear" onClick={() => onQuery('')} aria-label={t('清除搜索')}>
              <X size={13} />
            </button>
          ) : (
            <kbd>/</kbd>
          )}
        </div>

        <nav className="sidebar__nav" aria-label={t('工具视图')}>
          <p className="sidebar__label">{t('工作台')}</p>
          <button
            type="button"
            className={`navitem${view === 'all' && !category ? ' is-active' : ''}`}
            aria-current={view === 'all' && !category ? 'page' : undefined}
            onClick={() => {
              onView('all');
              onCategory(null);
            }}
          >
            <LayoutGrid size={15} strokeWidth={1.7} />
            <span>{t('全部产品')}</span>
            <em>{tools.length}</em>
          </button>
          <button
            type="button"
            className={`navitem${view === 'favorites' ? ' is-active' : ''}`}
            aria-current={view === 'favorites' ? 'page' : undefined}
            onClick={() => onView('favorites')}
          >
            <Star size={15} strokeWidth={1.7} />
            <span>{t('我的收藏')}</span>
            <em>{favoriteCount}</em>
          </button>
          <button
            type="button"
            className={`navitem${view === 'recent' ? ' is-active' : ''}`}
            aria-current={view === 'recent' ? 'page' : undefined}
            onClick={() => onView('recent')}
          >
            <Clock size={15} strokeWidth={1.7} />
            <span>{t('最近使用')}</span>
            <em>{recentCount}</em>
          </button>
        </nav>

        <div className="sidebar__nav sidebar__nav--cats">
          <p className="sidebar__label">{t('工具分类')}</p>
          {categories.length === 0 ? (
            <p className="sidebar__hint">{t('暂无分类')}</p>
          ) : (
            categories.map((cat) => (
              <button
                type="button"
                key={categoryLabel(cat.name, t)}
                className={`navitem${category === cat.name ? ' is-active' : ''}`}
                aria-current={category === cat.name ? 'true' : undefined}
                onClick={() => onCategory(category === cat.name ? null : cat.name)}
              >
                <span className="navdot" aria-hidden="true" />
                <span>{categoryLabel(cat.name, t)}</span>
                <em>{cat.count}</em>
              </button>
            ))
          )}
        </div>

        <div className="sidebar__foot">
          <button type="button" className="navitem navitem--admin" onClick={onAdmin}>
            <ShieldCheck size={15} strokeWidth={1.7} />
            <span>{t(admin ? '管理控制台' : '管理员登录')}</span>
            <em>{admin ? t('已登录') : 'ADMIN'}</em>
          </button>
          <p className="sidebar__legal">
            <span className="pulse-dot" aria-hidden="true" /> {t('内部工程平台 · 受控访问')}
          </p>
        </div>
      </aside>
    </>
  );
}
