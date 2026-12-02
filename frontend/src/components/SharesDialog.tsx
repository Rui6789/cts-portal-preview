import { useI18n } from '../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import Dialog from './Dialog';
import { api, type Tool } from '../lib/api';

type Share = { id: string | number; remaining: number | null; max_visits: number; used: number; revoked: boolean; created_at: string };
export default function SharesDialog({ tool, onClose }: { tool: Tool; onClose: () => void }) {
  const { t } = useI18n();
  const [shares, setShares] = useState<Share[]>([]);
  const [loading, setLoading] = useState(true);
  const [password, setPassword] = useState('');
  const [maxVisits, setMaxVisits] = useState('1');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ id: string | number; url: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const working = useRef(false);
  const path = `/api/admin/tools/${encodeURIComponent(String(tool.id))}/shares`;
  useEffect(() => {
    let alive = true;
    api<{ shares: Share[] }>(path).then(data => { if (alive) setShares(data.shares); })
      .catch(err => { if (alive) setError(err.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [path]);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (working.current) return;
    const count = Number(maxVisits);
    if (password.length < 8) { setError("独立分享密码至少需要 8 个字符"); return; }
    if (!maxVisits.trim() || !Number.isInteger(count) || count < 0 || count > 100000) { setError("访问次数必须是 0–100000 的整数"); return; }
    working.current = true; setBusy(true); setError(''); setCopied(false);
    try {
      const data = await api<{ share: Share; url: string }>(path, { method: 'POST', json: { password, max_visits: count } });
      setShares(items => [data.share, ...items]);
      // Raw tokens are available only in this creation response, never in list metadata.
      if (!/^\/share\/[^/?#]+$/.test(data.url)) throw new Error("服务未返回有效分享链接，请刷新记录后确认。");
      setCreated({ id: data.share.id, url: new URL(data.url, window.location.origin).href });
    } catch (err) { setError(err instanceof Error ? err.message : "创建失败"); }
    finally { setPassword(''); working.current = false; setBusy(false); }
  }
  async function revoke(share: Share) {
    if (working.current) return;
    working.current = true; setBusy(true); setError('');
    try {
      await api(`/api/admin/shares/${encodeURIComponent(String(share.id))}`, { method: 'DELETE' });
      setShares(items => items.map(item => item.id === share.id ? { ...item, revoked: true } : item));
      if (created?.id === share.id) setCreated(null);
    } catch (err) { setError(err instanceof Error ? err.message : "撤销失败"); }
    finally { working.current = false; setBusy(false); }
  }
  async function copy() {
    if (!created) return;
    try { await navigator.clipboard.writeText(created.url); setCopied(true); }
    catch { setError("自动复制失败，请选择下方链接手动复制。"); }
  }
  return <Dialog open title={t("分享 · {title}", { title: tool.title })} onClose={onClose} dismissible={!busy} wide
    description={t("独立分享密码与工具/管理员密码分开设置。限次分享每次成功验证并申请打开消耗一次，不按人数计数；失败密码不消耗次数。设为 0 则永久有效（不限次数），仍可撤销。")}>
    <p className="notice notice--info">{t("链接仅在创建成功后显示一次，请立即复制并单独告知接收者密码。密码不会保存在浏览器；关闭此窗口后无法再次查看原始链接。")}</p>
    <form onSubmit={create} noValidate className="share-form">
      <div className="field"><label htmlFor="share-password">{t("独立分享密码")}</label>
        <input id="share-password" className="input" type="password" autoComplete="new-password" minLength={8} required value={password} disabled={busy} onChange={e => setPassword(e.target.value)} />
        <span className="field__hint">{t("至少 8 个字符，请勿复用管理员密码。")}</span></div>
      <div className="field"><label htmlFor="share-max-visits">{t("最大访问次数")}</label>
        <input id="share-max-visits" className="input" type="number" inputMode="numeric" min={0} max={100000} step={1} required value={maxVisits} disabled={busy} onChange={e => setMaxVisits(e.target.value)} aria-describedby="share-max-visits-hint" />
        <span id="share-max-visits-hint" className="field__hint">{t("0 表示永久有效（不限次数）")}</span></div>
      <button className="primary-btn" type="submit" disabled={busy || loading}>{t("创建分享")}</button>
    </form>
    {error ? <p className="form-error" role="alert">{t(error)}</p> : null}
    {created ? <div className="share-result"><label htmlFor="created-share-url">{t("新建分享链接")}</label>
      <input id="created-share-url" className="input input--code" value={created.url} readOnly onFocus={e => e.target.select()} />
      <button className="ghost-btn" type="button" onClick={() => void copy()}>{t("复制分享链接")}</button>
      {copied ? <span role="status">{t("链接已复制")}</span> : null}</div> : null}
    <h3 className="share-list-title">{t("分享记录")}</h3>
    {loading ? <p role="status">{t("正在加载分享…")}</p> : !shares.length ? <p>{t("暂无分享记录")}</p> : <ul className="share-list">
      {shares.map(share => <li key={share.id} className="share-row"><div>
        <strong>{t("分享 {id}", { id: share.id })}</strong><p>{share.max_visits === 0 ? t("永久有效（不限次数）") : t("剩余 {remaining} / {max}", { remaining: share.remaining ?? 0, max: share.max_visits })} · {t("已使用 {used}", { used: share.used })}</p>
        <time dateTime={share.created_at}>{share.created_at}</time>
      </div>{share.revoked ? <span className="badge">{t("已撤销")}</span> : <button type="button" className="ghost-btn" disabled={busy} aria-label={t("撤销分享 {id}", { id: share.id })} onClick={() => void revoke(share)}>{t("撤销")}</button>}</li>)}
    </ul>}
  </Dialog>;
}
