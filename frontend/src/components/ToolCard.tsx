import { categoryLabel } from '../lib/category-label';
import { Star } from 'lucide-react';
import type { Tool } from '../lib/api';
import { toolPath } from '../lib/links';
import { useI18n } from '../lib/i18n';
import ToolMotif, { motifFor } from './ToolMotif';

function formatDate(value: string | undefined, locale: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  return new Intl.DateTimeFormat(locale, { month: '2-digit', day: '2-digit' }).format(date);
}

export default function ToolCard({
  tool,
  index,
  favorite,
  onToggleFavorite,
  onOpen,
}: {
  tool: Tool;
  index: number;
  favorite: boolean;
  onToggleFavorite: (tool: Tool) => void;
  onOpen: (tool: Tool) => void;
}) {
  const { t, language } = useI18n();
  const variant = motifFor(tool.icon, index);
  const id = String(tool.id);
  return (
    <article className={`tool-card tool-card--${variant}`}>
      <div className="tool-card__visual">
        <ToolMotif variant={variant} uid={`card-${id}`} />
        <span className="tool-card__cat">{categoryLabel(tool.category, t)}</span>
        {tool.protected ? (
          <span className="tool-card__flag" title={t('需要访问密码')}>
            {t('受保护')}
          </span>
        ) : null}
      </div>
      <div className="tool-card__body">
        <div className="tool-card__titlerow">
          <h3>
            <a
              href={toolPath(tool)}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
                event.preventDefault();
                onOpen(tool);
              }}
            >
              {tool.title}
            </a>
          </h3>
          <button
            type="button"
            className={`star-btn${favorite ? ' is-on' : ''}`}
            aria-pressed={favorite}
            aria-label={t(favorite ? '取消收藏 {title}' : '收藏 {title}', { title: tool.title })}
            onClick={() => onToggleFavorite(tool)}
          >
            <Star size={15} strokeWidth={1.7} fill={favorite ? 'currentColor' : 'none'} />
          </button>
        </div>
        <p className="tool-card__desc">{tool.description || t('该产品暂未填写说明。')}</p>
        <div className="tool-card__meta">
          <div className="taglist">
            {tool.tags.slice(0, 3).map((tag) => (
              <span className="tag" key={tag}>
                {tag}
              </span>
            ))}
          </div>
          <span className="tool-card__stamp">
            {tool.version ? `v${tool.version}` : ''}
            {tool.version && tool.updated_at ? ' · ' : ''}
            {formatDate(tool.updated_at, language === 'en' ? 'en-US' : 'zh-CN')}
          </span>
        </div>
      </div>
    </article>
  );
}
