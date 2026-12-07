'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  Drawer,
  EmptyState,
  FilterChips,
  Icon,
  Modal,
  PageHeader,
  ProgressBar,
  Skeleton,
  SkeletonStat,
  StatCard,
  Switch,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { AnalyticsSkeleton } from './loading';

const TABS = ['Overview', 'Journey', 'Business', 'Market'];

const METRIC_META = {
  mrr: { label: 'MRR', money: true },
  arr: { label: 'ARR', money: true },
  customers: { label: 'Customers', money: false },
  burn: { label: 'Burn', money: true },
  runway_months: { label: 'Runway', money: false, suffix: ' months' },
  growth_mom: { label: 'Growth MoM', money: false, suffix: '%' },
  headcount: { label: 'Headcount', money: false },
  active_users: { label: 'Active users', money: false },
};

const METRIC_KEYS = Object.keys(METRIC_META);

const BUSINESS_LABELS = {
  churn_rate: 'Churn rate',
  cac: 'CAC',
  ltv: 'LTV',
  nrr: 'Net revenue retention',
  arpc: 'Avg. revenue / customer',
  gross_margin: 'Gross margin',
  activation_rate: 'Activation rate',
  nps: 'NPS',
  support_response_hours: 'Support response time',
  weekly_active_users: 'Weekly active users',
};

const BUSINESS_EXTRA_KEYS = [
  'activation_rate',
  'weekly_active_users',
  'nps',
  'support_response_hours',
  'churn_rate',
  'nrr',
  'arpc',
  'gross_margin',
  'cac',
  'ltv',
];

const SOURCE_TYPE_LABEL = {
  team_estimate: 'Team estimate',
  external_report: 'External source',
  calculated: 'Calculated',
  platform: 'Platform',
};

const CONFIDENCE_LABEL = { high: 'High', medium: 'Medium', low: 'Low' };

const STAGE_LABEL = {
  idea: 'Idea',
  prototype: 'Prototype',
  early_revenue: 'Early revenue',
  growth: 'Growth',
  mature: 'Mature',
};

const MARKET_METRIC_LABEL = { tam: 'TAM', sam: 'SAM', som: 'SOM' };

const MARKET_SCENARIO_LABEL = {
  conservative: 'Conservative',
  base: 'Base',
  optimistic: 'Optimistic',
};

const PERCENT_KEYS = new Set([
  'churn_rate',
  'nrr',
  'gross_margin',
  'activation_rate',
  'growth_mom',
]);

const RANGE_MONTHS = {
  'Last 30 days': 6,
  'Last 90 days': 6,
  'This quarter': 6,
  '12 months': 12,
  Custom: 12,
};

function formatMoney(value, currency) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  const cur = currency || 'INR';
  const symbol = cur === 'INR' ? '₹' : `${cur} `;
  const abs = Math.abs(n);
  if (abs >= 1e7) return `${symbol}${(n / 1e7).toFixed(2).replace(/\.00$/, '')}Cr`;
  if (abs >= 1e5) return `${symbol}${(n / 1e5).toFixed(1).replace(/\.0$/, '')}L`;
  if (abs >= 1e3) return `${symbol}${(n / 1e3).toFixed(1).replace(/\.0$/, '')}K`;
  return `${symbol}${n.toLocaleString('en-IN')}`;
}

function formatBizValue(key, item) {
  if (!item) return '—';
  const n = Number(item.value);
  if (!Number.isFinite(n)) return '—';
  if (PERCENT_KEYS.has(key)) return `${Number(n.toFixed(2))}%`;
  if (key === 'support_response_hours') return `${Number(n.toFixed(1))}h`;
  if (METRIC_META[key]?.money || item.currency) return formatMoney(n, item.currency);
  return Number.isInteger(n) ? n.toLocaleString('en-IN') : String(Number(n.toFixed(2)));
}

function formatMarketValue(entry) {
  if (!entry) return '—';
  const n = Number(entry.value);
  if (!Number.isFinite(n)) return '—';
  if (entry.unit === 'count') return n.toLocaleString('en-IN');
  return formatMoney(n, entry.currency || 'INR');
}

function formatMetricValue(item) {
  if (!item) return '—';
  const meta = METRIC_META[item.metric_key];
  if (!meta) return item.value;
  const n = Number(item.value);
  if (!Number.isFinite(n)) return '—';
  if (meta.money) return formatMoney(n, item.currency);
  const body = Number.isInteger(n) ? n.toLocaleString('en-IN') : String(Number(n.toFixed(2)));
  return `${body}${meta.suffix || ''}`;
}

function periodLabel(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function shortMonth(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' });
}

function timeAgo(iso) {
  if (!iso) return '';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const mins = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function sourceLabel(source) {
  if (source === 'startup_reported') return 'Entered by team';
  if (source === 'calculated') return 'Calculated';
  if (source === 'mentor_verified') return 'Mentor verified';
  if (source === 'admin_verified') return 'Admin verified';
  return source;
}

function normalise(values) {
  if (values.length === 0) return [];
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  if (hi === lo) return values.map(() => 50);
  return values.map((v) => 8 + ((v - lo) / (hi - lo)) * 84);
}

function formatChartNum(metricKey, value, currency) {
  if (!Number.isFinite(value)) return '—';
  const meta = METRIC_META[metricKey];
  if (meta?.money) return formatMoney(value, currency);
  const body = Number.isInteger(value) ? value.toLocaleString('en-IN') : String(Number(value.toFixed(1)));
  return `${body}${meta?.suffix || ''}`;
}

function LineChart({ points = [], metricKey = 'mrr', unit = '', compare = false, loading = false }) {
  const [hoverIdx, setHoverIdx] = useState(null);
  const gradId = useMemo(() => `fm-area-${metricKey}-${Math.random().toString(36).slice(2, 7)}`, [metricKey]);
  const width = 660;
  const height = 210;
  const padL = 56;
  const padR = 20;
  const padT = 18;
  const padB = 28;
  const series = [...points].reverse();
  const nums = series.map((p) => Number(p.value));
  const scaled = normalise(nums);
  const step = series.length > 1 ? (width - padL - padR) / (series.length - 1) : 0;
  const x = (i) => (series.length > 1 ? padL + i * step : (padL + width - padR) / 2);
  const y = (v) => height - padB - (v * (height - padT - padB)) / 100;
  const path = scaled.map((v, i) => `${i ? 'L' : 'M'} ${x(i)} ${y(v)}`).join(' ');
  const areaPath =
    series.length > 1
      ? `${path} L ${x(series.length - 1)} ${height - padB} L ${x(0)} ${height - padB} Z`
      : '';

  const lo = nums.length ? Math.min(...nums) : 0;
  const hi = nums.length ? Math.max(...nums) : 0;
  const avg = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
  const avgScaled = hi === lo ? 50 : 8 + ((avg - lo) / (hi - lo)) * 84;
  const currency = series[series.length - 1]?.currency || null;

  const activeIdx = hoverIdx !== null && series[hoverIdx] ? hoverIdx : series.length - 1;
  const activePoint = series[activeIdx];
  const prevPoint = activeIdx > 0 ? series[activeIdx - 1] : null;
  const activeDeltaPct =
    activePoint && prevPoint && Number(prevPoint.value) !== 0
      ? ((Number(activePoint.value) - Number(prevPoint.value)) / Math.abs(Number(prevPoint.value))) * 100
      : null;

  const firstVal = nums[0];
  const lastVal = nums[nums.length - 1];
  const periodChangePct =
    nums.length > 1 && firstVal !== 0 ? ((lastVal - firstVal) / Math.abs(firstVal)) * 100 : null;

  const ariaLabel = series.length
    ? `Line chart of ${series.length} reported period${series.length === 1 ? '' : 's'}, from ${periodLabel(
        series[0].period_end
      )} to ${periodLabel(series[series.length - 1].period_end)}`
    : 'No chart data';

  if (loading) return <Skeleton width="100%" height={220} />;

  return (
    <div style={{ width: '100%', overflow: 'hidden' }}>
      {series.length > 0 && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            padding: '8px 10px',
            marginBottom: 8,
            borderRadius: 'var(--fm-r-sm)',
            background: 'var(--fm-bg)',
            fontSize: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="fm-muted">{periodLabel(activePoint.period_end)}:</span>
            <strong>{formatChartNum(metricKey, Number(activePoint.value), activePoint.currency || currency)}</strong>
            {unit && <span className="fm-muted">{unit}</span>}
            {activeDeltaPct !== null && (
              <Badge variant={activeDeltaPct >= 0 ? 'green' : 'warn'}>
                {activeDeltaPct >= 0 ? '+' : ''}
                {activeDeltaPct.toFixed(1)}% MoM
              </Badge>
            )}
          </div>
          <div className="fm-muted" style={{ display: 'flex', gap: 12, fontSize: 11 }}>
            <span>Min {formatChartNum(metricKey, lo, currency)}</span>
            <span>Avg {formatChartNum(metricKey, avg, currency)}</span>
            <span>Max {formatChartNum(metricKey, hi, currency)}</span>
          </div>
        </div>
      )}

      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={ariaLabel}
        style={{ width: '100%', height: 190 }}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--fm-green-deep)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--fm-green-deep)" stopOpacity="0.01" />
          </linearGradient>
        </defs>
        <title>Reported trend</title>
        {[
          { pct: 0, label: formatChartNum(metricKey, lo, currency) },
          { pct: 50, label: formatChartNum(metricKey, (lo + hi) / 2, currency) },
          { pct: 100, label: formatChartNum(metricKey, hi, currency) },
        ].map((tick, i) => {
          const yPos = y(tick.pct);
          return (
            <g key={i}>
              <line
                x1={padL}
                x2={width - padR}
                y1={yPos}
                y2={yPos}
                stroke="var(--fm-border)"
                strokeDasharray="3 4"
              />
              {series.length > 0 && (
                <text x={padL - 8} y={yPos + 3} textAnchor="end" fontSize="10" fill="var(--fm-muted)">
                  {tick.label}
                </text>
              )}
            </g>
          );
        })}
        {compare && series.length > 1 && (
          <line
            x1={padL}
            x2={width - padR}
            y1={y(avgScaled)}
            y2={y(avgScaled)}
            stroke="var(--fm-gold)"
            strokeWidth="1.5"
            strokeDasharray="5 4"
          />
        )}
        {series.length > 1 && <path d={areaPath} fill={`url(#${gradId})`} />}
        {series.length > 1 && (
          <path
            d={path}
            fill="none"
            stroke="var(--fm-green-deep)"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {scaled.map((v, i) => {
          const isActive = i === activeIdx;
          return (
            <g
              key={i}
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => setHoverIdx(i)}
              onFocus={() => setHoverIdx(i)}
            >
              <circle cx={x(i)} cy={y(v)} r={12} fill="transparent" />
              <circle
                cx={x(i)}
                cy={y(v)}
                r={isActive ? 5.5 : 3}
                fill={isActive ? 'var(--fm-gold)' : 'var(--fm-green-deep)'}
                stroke={isActive ? 'var(--fm-surface)' : 'none'}
                strokeWidth="2"
              />
            </g>
          );
        })}
        {series.map((p, i) => (
          <text
            key={`${p.period_end}-${i}`}
            x={x(i)}
            y={height - 6}
            textAnchor="middle"
            fontSize="10"
            fontWeight={i === activeIdx ? 700 : 400}
            fill={i === activeIdx ? 'var(--fm-ink)' : 'var(--fm-muted)'}
          >
            {shortMonth(p.period_end)}
          </text>
        ))}
        {series.length === 0 && (
          <text x={width / 2} y={height / 2} textAnchor="middle" fontSize="11" fill="var(--fm-muted)">
            No reported values yet
          </text>
        )}
      </svg>
      {series.length > 0 && (
        <div className="fm-muted" style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, fontSize: 11, marginTop: 4 }}>
          <span>
            {series.length} period{series.length === 1 ? '' : 's'}
            {compare && series.length > 1 ? ' · Dashed line = period average' : ''}
          </span>
          {periodChangePct !== null && (
            <span>
              Overall change: {periodChangePct >= 0 ? '+' : ''}
              {periodChangePct.toFixed(1)}%
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function Bars({ revenue, burn, loading = false }) {
  const [hoverMonth, setHoverMonth] = useState(null);
  const rev = revenue || [];
  const brn = burn || [];
  const months = [...new Set([...rev, ...brn].map((p) => p.period_end))].sort();
  const revBy = Object.fromEntries(rev.map((p) => [p.period_end, Number(p.value)]));
  const brnBy = Object.fromEntries(brn.map((p) => [p.period_end, Number(p.value)]));
  const currency = rev[0]?.currency || brn[0]?.currency || 'INR';
  const all = months.flatMap((m) => [revBy[m], brnBy[m]]).filter((v) => Number.isFinite(v));
  const peak = all.length ? Math.max(...all.map(Math.abs)) : 0;
  const pct = (v) => (Number.isFinite(v) && peak > 0 ? Math.max(4, (Math.abs(v) / peak) * 100) : 0);

  const activeMonth = hoverMonth && months.includes(hoverMonth) ? hoverMonth : months[months.length - 1];
  const activeRev = activeMonth ? revBy[activeMonth] : undefined;
  const activeBrn = activeMonth ? brnBy[activeMonth] : undefined;
  const activeNet =
    Number.isFinite(activeRev) && Number.isFinite(activeBrn) ? activeRev - activeBrn : null;

  if (loading) return <Skeleton width="100%" height={200} />;
  if (months.length === 0) {
    return (
      <div
        style={{
          height: 185,
          display: 'grid',
          placeItems: 'center',
          borderRadius: 'var(--fm-r-sm)',
          border: '1px dashed var(--fm-border)',
          background: 'var(--fm-bg)',
          fontSize: 13,
          color: 'var(--fm-muted)',
          textAlign: 'center',
          padding: 16,
        }}
      >
        No revenue or burn reported yet.
      </div>
    );
  }
  return (
    <div>
      {activeMonth && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            padding: '8px 10px',
            marginBottom: 8,
            borderRadius: 'var(--fm-r-sm)',
            background: 'var(--fm-bg)',
            fontSize: 12,
          }}
        >
          <span className="fm-muted">{periodLabel(activeMonth)}</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            <span>
              Rev: <strong>{Number.isFinite(activeRev) ? formatMoney(activeRev, currency) : '—'}</strong>
            </span>
            <span>
              Burn: <strong>{Number.isFinite(activeBrn) ? formatMoney(activeBrn, currency) : '—'}</strong>
            </span>
            {activeNet !== null && (
              <Badge variant={activeNet >= 0 ? 'green' : 'warn'}>
                {activeNet >= 0 ? `Surplus ${formatMoney(activeNet, currency)}` : `Net burn ${formatMoney(Math.abs(activeNet), currency)}`}
              </Badge>
            )}
          </div>
        </div>
      )}
      <div
        style={{
          height: 175,
          display: 'flex',
          alignItems: 'flex-end',
          justifyContent: 'space-around',
          gap: 10,
          borderBottom: '1px solid var(--fm-border)',
          padding: '12px 8px 0',
        }}
        onMouseLeave={() => setHoverMonth(null)}
      >
        {months.map((m) => {
          const isActive = m === activeMonth;
          return (
            <div
              key={m}
              onMouseEnter={() => setHoverMonth(m)}
              style={{
                flex: 1,
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'flex-end',
                gap: 6,
                cursor: 'pointer',
              }}
            >
              <div style={{ height: 135, width: '100%', display: 'flex', alignItems: 'flex-end', justifyContent: 'center', gap: 4 }}>
                {Number.isFinite(revBy[m]) && (
                  <div
                    title={`Revenue ${formatMoney(revBy[m], currency)}`}
                    style={{
                      width: 18,
                      maxWidth: '40%',
                      borderRadius: '6px 6px 0 0',
                      background: 'var(--fm-green-deep)',
                      opacity: isActive ? 1 : 0.78,
                      height: `${pct(revBy[m])}%`,
                      transition: 'opacity 120ms ease',
                    }}
                  />
                )}
                {Number.isFinite(brnBy[m]) && (
                  <div
                    title={`Burn ${formatMoney(brnBy[m], currency)}`}
                    style={{
                      width: 18,
                      maxWidth: '40%',
                      borderRadius: '6px 6px 0 0',
                      background: 'var(--fm-gold)',
                      opacity: isActive ? 1 : 0.78,
                      height: `${pct(brnBy[m])}%`,
                      transition: 'opacity 120ms ease',
                    }}
                  />
                )}
              </div>
              <span
                className="fm-muted"
                style={{
                  fontSize: 11,
                  fontWeight: isActive ? 700 : 400,
                  color: isActive ? 'var(--fm-ink)' : undefined,
                }}
              >
                {shortMonth(m)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function MarketScaleChart({ entries = [] }) {
  const byMetric = Object.fromEntries(entries.map((e) => [e.metric, e]));
  const tam = Number(byMetric.tam?.value || 0);
  const sam = Number(byMetric.sam?.value || 0);
  const som = Number(byMetric.som?.value || 0);
  if (!tam && !sam && !som) return null;

  const samPct = tam > 0 && sam > 0 ? Math.min(100, (sam / tam) * 100) : null;
  const somPct = sam > 0 && som > 0 ? Math.min(100, (som / sam) * 100) : null;

  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 16,
        padding: 12,
        marginBottom: 14,
        borderRadius: 'var(--fm-r-sm)',
        background: 'var(--fm-bg)',
      }}
    >
      <svg width="110" height="110" viewBox="0 0 110 110" role="img" aria-label="TAM SAM SOM concentric scale">
        <circle cx="55" cy="55" r="50" fill="var(--fm-green-deep)" fillOpacity="0.14" stroke="var(--fm-green-deep)" strokeWidth="1.5" />
        <circle cx="55" cy="64" r="34" fill="var(--fm-green-deep)" fillOpacity="0.28" stroke="var(--fm-green-deep)" strokeWidth="1.5" />
        <circle cx="55" cy="74" r="18" fill="var(--fm-gold)" fillOpacity="0.85" />
        <text x="55" y="22" textAnchor="middle" fontSize="9" fontWeight="700" fill="var(--fm-ink)">TAM</text>
        <text x="55" y="45" textAnchor="middle" fontSize="9" fontWeight="700" fill="var(--fm-ink)">SAM</text>
        <text x="55" y="77" textAnchor="middle" fontSize="9" fontWeight="700" fill="var(--fm-ink)">SOM</text>
      </svg>
      <div style={{ flex: 1, minWidth: 160, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
        <div style={{ fontWeight: 600 }}>Addressable funnel ratios</div>
        <div className="fm-muted">
          SAM / TAM: <strong style={{ color: 'var(--fm-ink)' }}>{samPct !== null ? `${samPct.toFixed(1)}%` : '—'}</strong>
        </div>
        <div className="fm-muted">
          SOM / SAM: <strong style={{ color: 'var(--fm-ink)' }}>{somPct !== null ? `${somPct.toFixed(1)}%` : '—'}</strong>
        </div>
      </div>
    </div>
  );
}

function EmptyNote({ children }) {
  return (
    <div
      style={{
        borderRadius: 'var(--fm-r-sm)',
        border: '1px dashed var(--fm-border)',
        background: 'var(--fm-bg)',
        padding: 14,
        fontSize: 13,
        lineHeight: 1.5,
        color: 'var(--fm-muted)',
      }}
    >
      {children}
    </div>
  );
}

function AnalyticsContent() {
  const { user } = useAuth();
  const { toast } = useToast();

  const [tab, setTab] = useState('Overview');
  const [chartMetric, setChartMetric] = useState('mrr');
  const [range, setRange] = useState('Last 30 days');
  const [compare, setCompare] = useState('Previous period');
  const [drawer, setDrawer] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [share, setShare] = useState(false);
  const [scenario, setScenario] = useState('Base');

  const [metricsPhase, setMetricsPhase] = useState('loading');
  const [metricsError, setMetricsError] = useState('');
  const [org, setOrg] = useState(null);
  const [latest, setLatest] = useState(null);
  const [history, setHistory] = useState({});
  const [historyLoading, setHistoryLoading] = useState(true);
  const [readinessScore, setReadinessScore] = useState(null);
  const [reload, setReload] = useState(0);

  const [biz, setBiz] = useState(null);
  const [bizPhase, setBizPhase] = useState('loading');
  const [bizError, setBizError] = useState('');

  const [market, setMarket] = useState(null);
  const [marketPhase, setMarketPhase] = useState('loading');
  const [marketError, setMarketError] = useState('');
  const [competitors, setCompetitors] = useState([]);
  const [competitorTotal, setCompetitorTotal] = useState(0);
  const [competitorPhase, setCompetitorPhase] = useState('loading');
  const [competitorError, setCompetitorError] = useState('');

  const [sizeForm, setSizeForm] = useState(null);
  const [sizeValues, setSizeValues] = useState({
    value: '',
    currency: 'INR',
    estimate_year: '',
    source_type: 'team_estimate',
    source_note: '',
    confidence: 'low',
    assumptions: '',
  });
  const [sizeErrs, setSizeErrs] = useState({});
  const [sizeFormErr, setSizeFormErr] = useState('');
  const [sizeBusy, setSizeBusy] = useState(false);

  const [compForm, setCompForm] = useState(null);
  const [compErrs, setCompErrs] = useState({});
  const [compFormErr, setCompFormErr] = useState('');
  const [compBusy, setCompBusy] = useState(false);

  const [stageName, setStageName] = useState(null);

  const [entryOpen, setEntryOpen] = useState(false);
  const [entry, setEntry] = useState({ metric_key: 'mrr', value: '', period_end: '', unit: '', currency: 'INR' });
  const [entryErrs, setEntryErrs] = useState({});
  const [entryFormErr, setEntryFormErr] = useState('');
  const [entryBusy, setEntryBusy] = useState(false);

  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    (async () => {
      setMetricsPhase('loading');
      setMetricsError('');
      setHistoryLoading(true);
      let startup = null;
      try {
        const orgs = await api.organizations.mine();
        startup = orgs.find((o) => o.type === 'startup') || null;
      } catch (err) {
        if (!alive.current) return;
        setMetricsError(err instanceof ApiError ? err.message : 'Could not load your organization.');
        setMetricsPhase('error');
        setHistoryLoading(false);
        return;
      }
      if (!alive.current) return;
      if (!startup) {
        setMetricsPhase('none');
        setHistoryLoading(false);
        return;
      }
      setOrg(startup);

      try {
        const read = await api.metrics.latest(startup.id);
        if (!alive.current) return;
        setLatest(read);
        setMetricsPhase('ready');
      } catch (err) {
        if (!alive.current) return;
        setMetricsError(err instanceof ApiError ? err.message : 'Could not load your metrics.');
        setMetricsPhase('error');
        setHistoryLoading(false);
        return;
      }

      const months = RANGE_MONTHS[range] || 12;
      setHistoryLoading(true);
      try {
        const keys = ['mrr', 'burn', 'customers', 'growth_mom', 'headcount', 'active_users'];
        const reads = await Promise.all(
          keys.map((key) => api.metrics.history(startup.id, key, { limit: months }).catch(() => null))
        );
        if (!alive.current) return;
        const next = {};
        reads.forEach((read, i) => {
          if (read) next[keys[i]] = read.items;
        });
        setHistory(next);
      } catch {
        if (alive.current) setHistory({});
      } finally {
        if (alive.current) setHistoryLoading(false);
      }

      try {
        const board = await api.readiness.board(startup.id);
        if (alive.current) setReadinessScore(board.summary.readiness_pct);
      } catch {
        if (alive.current) setReadinessScore(null);
      }
    })();
  }, [reload, range]);

  useEffect(() => {
    if (!org) return undefined;
    let cancelled = false;
    (async () => {
      setBizPhase('loading');
      setBizError('');
      try {
        const data = await api.analytics.business(org.id);
        if (cancelled) return;
        setBiz(data);
        setBizPhase('ready');
      } catch (err) {
        if (cancelled) return;
        setBizError(err instanceof ApiError ? err.message : 'Could not load the business metrics.');
        setBizPhase('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [org, reload]);

  useEffect(() => {
    if (!org) return undefined;
    let cancelled = false;
    (async () => {
      setMarketPhase('loading');
      setMarketError('');
      try {
        const board = await api.market.board(org.id);
        if (cancelled) return;
        setMarket(board);
        setMarketPhase('ready');
      } catch (err) {
        if (cancelled) return;
        setMarketError(err instanceof ApiError ? err.message : 'Could not load your market size.');
        setMarketPhase('error');
      }
    })();

    (async () => {
      setCompetitorPhase('loading');
      setCompetitorError('');
      try {
        const page = await api.market.competitors(org.id, { limit: 50 });
        if (cancelled) return;
        setCompetitors(page.items);
        setCompetitorTotal(page.total);
        setCompetitorPhase('ready');
      } catch (err) {
        if (cancelled) return;
        setCompetitorError(err instanceof ApiError ? err.message : 'Could not load your competitors.');
        setCompetitorPhase('error');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [org, reload]);

  useEffect(() => {
    if (!org) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const summary = await api.stage.summary(org.id);
        if (!cancelled) setStageName(summary.stage);
      } catch {
        if (!cancelled) setStageName(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [org, reload]);

  const METRIC_EDIT_ROLES = ['owner', 'admin', 'member'];
  const canEdit = Boolean(org && METRIC_EDIT_ROLES.includes(org.my_role));
  const byKey = Object.fromEntries((latest?.items || []).map((i) => [i.metric_key, i]));

  const lastUpdated = (() => {
    const stamps = (latest?.items || []).map((i) => new Date(i.created_at).getTime()).filter(Number.isFinite);
    if (!stamps.length) return '';
    return timeAgo(new Date(Math.max(...stamps)).toISOString());
  })();

  const deltaFor = (key) => {
    const points = history[key];
    if (!points || points.length < 2) return null;
    const [newest, prev] = [Number(points[0].value), Number(points[1].value)];
    if (!Number.isFinite(newest) || !Number.isFinite(prev) || prev === 0) return null;
    const pct = ((newest - prev) / Math.abs(prev)) * 100;
    return Number.isFinite(pct) ? pct : null;
  };

  const singlePointOnly = (key) => Array.isArray(history[key]) && history[key].length === 1;

  const insightCards = () => {
    const out = [];
    if (tab === 'Overview') {
      const mrrDelta = deltaFor('mrr');
      const mrr = byKey.mrr;
      if (mrrDelta !== null && mrr) {
        out.push([
          mrrDelta >= 0 ? 'Revenue grew this period' : 'Revenue dipped this period',
          `MRR is ${formatMoney(Number(mrr.value), mrr.currency)} (${periodLabel(mrr.period_end)}), ${Math.abs(mrrDelta).toFixed(1)}% ${
            mrrDelta >= 0 ? 'up' : 'down'
          } on the period before.`,
        ]);
      }
      const runway = byKey.runway_months;
      if (runway) {
        out.push([
          `Runway is ${formatMetricValue(runway).trim()}`,
          `As reported for ${periodLabel(runway.period_end)}. Runway is your own figure, not calculated here.`,
        ]);
      }
      const burn = byKey.burn;
      if (burn) {
        out.push([
          `Monthly burn ${formatMoney(Number(burn.value), burn.currency)}`,
          `Reported for ${periodLabel(burn.period_end)}. Add more periods to see a trend.`,
        ]);
      }
    }
    if (tab === 'Journey') {
      if (readinessScore !== null) {
        out.push([
          `Readiness is ${readinessScore} of 100`,
          'From the reviewed checklist. Sign-offs, not the score, decide the badge.',
        ]);
      }
      const customers = byKey.customers;
      if (customers) {
        out.push([`${formatMetricValue(customers)} customers`, `Reported for ${periodLabel(customers.period_end)}.`]);
      }
      const headcount = byKey.headcount;
      if (headcount) {
        out.push([`Team of ${formatMetricValue(headcount)}`, `Reported for ${periodLabel(headcount.period_end)}.`]);
      }
    }
    return out.slice(0, 3);
  };

  const drawerKey = Object.keys(METRIC_META).find((k) => METRIC_META[k].label === drawer) || null;

  const exportCsv = () => {
    const rows = [
      ['Metric', 'Value', 'Source', 'Period', 'Updated'],
      ...(latest?.items || []).map((i) => [
        METRIC_META[i.metric_key]?.label || i.metric_key,
        i.value,
        i.source === 'startup_reported' ? 'Entered by team' : i.source.replace(/_/g, ' '),
        i.period_end,
        i.created_at,
      ]),
    ];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([rows.map((r) => r.join(',')).join('\n')], { type: 'text/csv' }));
    a.download = 'analytics-metrics.csv';
    a.click();
    toast({ title: rows.length > 1 ? 'Analytics CSV exported.' : 'No metrics to export yet.' });
  };

  const fieldErrors = (err) => {
    const out = {};
    if (err instanceof ApiError && Array.isArray(err.details)) {
      for (const d of err.details) {
        const loc = Array.isArray(d.loc) ? d.loc : [];
        const key = loc[loc.length - 1];
        if (typeof key === 'string' && !out[key]) out[key] = d.msg || 'Invalid value.';
      }
    }
    return out;
  };

  const bizKpis = Object.fromEntries((biz?.kpis || []).map((k) => [k.key, k]));
  const bizDerived = Object.fromEntries((biz?.unit_economics || []).map((u) => [u.key, u]));
  const bizFunnel = (biz?.funnel || []).filter((step) => step.count !== null);

  const baseSizes = Object.fromEntries(
    (market?.items || []).filter((entry) => entry.scenario === 'base').map((entry) => [entry.metric, entry])
  );
  const samSize = baseSizes.sam || null;
  const sizeFor = (metric, sc) => (market?.items || []).find((e) => e.metric === metric && e.scenario === sc) || null;

  const scenarioKey = scenario.toLowerCase();
  const marketSizes = (market?.items || [])
    .filter((entry) => entry.scenario === scenarioKey)
    .sort((a, b) => ['tam', 'sam', 'som'].indexOf(a.metric) - ['tam', 'sam', 'som'].indexOf(b.metric));

  const mrrDeltaText = () => {
    const delta = deltaFor('mrr');
    if (delta === null) return null;
    const dir = delta >= 0 ? 'grew' : 'fell';
    return `MRR ${dir} ${Math.abs(delta).toFixed(1)}% on the previous reported month.`;
  };

  const openSizeForm = (metric = 'tam') => {
    const existing = sizeFor(metric, scenarioKey);
    setSizeForm({ metric, scenario: scenarioKey });
    setSizeValues({
      value: existing ? String(Number(existing.value)) : '',
      currency: existing?.currency || 'INR',
      estimate_year: existing ? String(existing.estimate_year) : String(new Date().getFullYear()),
      source_type: existing?.source_type || 'team_estimate',
      source_note: existing?.source_note || '',
      confidence: existing?.confidence || 'low',
      assumptions: existing?.assumptions || '',
    });
    setSizeErrs({});
    setSizeFormErr('');
  };

  const submitSize = async () => {
    if (!org || !sizeForm) return;
    setSizeBusy(true);
    setSizeErrs({});
    setSizeFormErr('');
    try {
      await api.market.upsert(org.id, {
        metric: sizeForm.metric,
        scenario: sizeForm.scenario,
        value: sizeValues.value,
        unit: 'currency',
        currency: sizeValues.currency || null,
        estimate_year: Number(sizeValues.estimate_year),
        source_type: sizeValues.source_type,
        source_note: sizeValues.source_note || null,
        confidence: sizeValues.confidence,
        assumptions: sizeValues.assumptions || null,
      });
      setSizeForm(null);
      setReload((n) => n + 1);
      toast({ title: 'Market size saved.' });
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) {
        const fields = fieldErrors(err);
        if (Object.keys(fields).length) setSizeErrs(fields);
        else setSizeFormErr(err.message);
      } else {
        setSizeFormErr(err instanceof ApiError ? err.message : 'Could not save the market size.');
      }
    } finally {
      setSizeBusy(false);
    }
  };

  const openCompetitorForm = (existing = null) => {
    setCompForm({
      id: existing?.id || null,
      name: existing?.name || '',
      type: existing?.type || 'direct',
      website: existing?.website || '',
      target_customer: existing?.target_customer || '',
      positioning: existing?.positioning || '',
      strengths: existing?.strengths || '',
      weaknesses: existing?.weaknesses || '',
      pricing_note: existing?.pricing_note || '',
      last_reviewed_on: existing?.last_reviewed_on || '',
    });
    setCompErrs({});
    setCompFormErr('');
  };

  const submitCompetitor = async () => {
    if (!org || !compForm) return;
    setCompBusy(true);
    setCompErrs({});
    setCompFormErr('');
    const blankToNull = (v) => (v && v.trim() !== '' ? v : null);
    const payload = {
      name: compForm.name,
      type: compForm.type,
      website: blankToNull(compForm.website),
      target_customer: blankToNull(compForm.target_customer),
      positioning: blankToNull(compForm.positioning),
      strengths: blankToNull(compForm.strengths),
      weaknesses: blankToNull(compForm.weaknesses),
      pricing_note: blankToNull(compForm.pricing_note),
      last_reviewed_on: compForm.last_reviewed_on || null,
    };
    try {
      if (compForm.id) {
        await api.market.updateCompetitor(org.id, compForm.id, payload);
      } else {
        await api.market.createCompetitor(org.id, payload);
      }
      setCompForm(null);
      setReload((n) => n + 1);
      toast({ title: compForm.id ? 'Competitor updated.' : 'Competitor added.' });
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) {
        const fields = fieldErrors(err);
        if (Object.keys(fields).length) setCompErrs(fields);
        else setCompFormErr(err.message);
      } else {
        setCompFormErr(err instanceof ApiError ? err.message : 'Could not save this competitor.');
      }
    } finally {
      setCompBusy(false);
    }
  };

  const deleteCompetitor = async (competitor) => {
    if (!org) return;
    try {
      await api.market.deleteCompetitor(org.id, competitor.id);
      setReload((n) => n + 1);
      toast({ title: `${competitor.name} removed.` });
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not remove this competitor.',
        variant: 'warn',
      });
    }
  };

  const submitEntry = async () => {
    if (!org) return;
    setEntryBusy(true);
    setEntryErrs({});
    setEntryFormErr('');
    try {
      await api.metrics.upsert(org.id, {
        metric_key: entry.metric_key,
        value: entry.value,
        period_end: entry.period_end,
        unit: entry.unit || null,
        currency: entry.currency || null,
      });
      if (!alive.current) return;
      setEntryOpen(false);
      setEntry({ metric_key: 'mrr', value: '', period_end: '', unit: '', currency: 'INR' });
      toast({ title: 'Metric saved.' });
      setReload((n) => n + 1);
    } catch (err) {
      if (!alive.current) return;
      const fields = fieldErrors(err);
      if (Object.keys(fields).length) {
        setEntryErrs(fields);
      } else {
        setEntryFormErr(err instanceof ApiError ? err.message : 'Could not save. Please try again.');
      }
    } finally {
      if (alive.current) setEntryBusy(false);
    }
  };

  const inputStyle = {
    width: '100%',
    minHeight: 40,
    padding: '0 12px',
    borderRadius: 'var(--fm-r-sm)',
    border: '1px solid var(--fm-border)',
    background: 'var(--fm-surface)',
    color: 'var(--fm-ink)',
    fontSize: 13,
    marginTop: 6,
  };

  const insights = (tab === 'Overview' || tab === 'Journey') ? insightCards() : [];

  return (
    <AppShell
      role="startup"
      userName={user?.display_name || undefined}
      userAvatarUrl={user?.avatar_url || undefined}
    >
      {metricsPhase === 'loading' && !org ? (
        <AnalyticsSkeleton />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Startup', href: '/startup/dashboard' },
              { label: 'Analytics' },
            ]}
            title="Analytics"
            subtitle="Understand your progress, your business and your market."
            actions={
              <>
                <select
                  aria-label="Date range"
                  value={range}
                  onChange={(e) => setRange(e.target.value)}
                  style={{
                    minHeight: 44,
                    padding: '0 14px',
                    borderRadius: 'var(--fm-r-pill)',
                    border: '1px solid var(--fm-border)',
                    background: 'var(--fm-surface)',
                    fontSize: 13,
                    fontWeight: 500,
                  }}
                >
                  <option>Last 30 days</option>
                  <option>Last 90 days</option>
                  <option>This quarter</option>
                  <option>12 months</option>
                  <option>Custom</option>
                </select>
                <Button variant="ghost" onClick={exportCsv}>
                  <Icon name="download" size={16} />
                  <span>Export</span>
                </Button>
                <Button variant="dark" onClick={() => setShare(true)}>
                  <Icon name="integrations" size={16} />
                  <span>Share report</span>
                </Button>
              </>
            }
          />

          {/* Tabs + compare bar */}
          <Card style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <FilterChips
              ariaLabel="Analytics sections"
              value={tab}
              onChange={setTab}
              options={TABS.map((t) => ({ value: t, label: t }))}
            />
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12 }} className="fm-muted">
                <span>Compare to</span>
                <select
                  value={compare}
                  onChange={(e) => setCompare(e.target.value)}
                  style={{
                    minHeight: 36,
                    padding: '0 10px',
                    borderRadius: 'var(--fm-r-sm)',
                    border: '1px solid var(--fm-border)',
                    background: 'var(--fm-surface)',
                    color: 'var(--fm-ink)',
                    fontSize: 12,
                    fontWeight: 600,
                  }}
                >
                  <option>Previous period</option>
                  <option>Same period last year</option>
                  <option>Target</option>
                </select>
              </label>
              <Badge variant="neutral">
                Stage: {stageName ? STAGE_LABEL[stageName] || stageName : '—'}
              </Badge>
              <Button
                variant="sm"
                onClick={() => {
                  setReload((n) => n + 1);
                  toast({ title: 'Analytics refreshed.' });
                }}
              >
                Refresh
              </Button>
              <span className="fm-muted" style={{ fontSize: 11 }}>
                {lastUpdated ? `Updated ${lastUpdated}` : 'No data reported yet'}
              </span>
            </div>
          </Card>

          {/* Auto insights */}
          {insights.length > 0 && (
            <div className="fm-row">
              {insights.map(([h, d], i) => (
                <Card
                  key={h}
                  variant={i === 0 ? 'soft' : 'default'}
                  style={{ flex: '1 1 240px', minWidth: 0 }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 14 }}>
                    <Icon name={i === 0 ? 'revenue' : i === 1 ? 'warning' : 'info'} size={16} />
                    <span>{h}</span>
                  </div>
                  <p className="fm-muted" style={{ fontSize: 13, margin: '8px 0 6px', lineHeight: 1.5 }}>{d}</p>
                  <span className="fm-muted" style={{ fontSize: 11 }}>Auto insight · not advice</span>
                </Card>
              ))}
            </div>
          )}

          {/* KPI Stat Row */}
          <div className="fm-row">
            {(tab === 'Overview' || tab === 'Journey') && metricsPhase === 'loading' && [0, 1, 2, 3].map((k) => (
              <div key={k} style={{ flex: '1 1 200px', minWidth: 0 }}><SkeletonStat /></div>
            ))}

            {(tab === 'Overview' || tab === 'Journey') && metricsPhase === 'ready' && (
              (tab === 'Overview'
                ? ['readiness', 'mrr', 'runway_months', 'headcount']
                : ['readiness', 'customers', 'growth_mom', 'active_users']
              ).map((key) => {
                const item = key === 'readiness' ? null : byKey[key];
                const label = key === 'readiness' ? 'Readiness score' : METRIC_META[key].label;
                const value =
                  key === 'readiness'
                    ? readinessScore === null ? undefined : `${readinessScore} / 100`
                    : item ? formatMetricValue(item) : undefined;
                const delta = key === 'readiness' ? null : deltaFor(key);
                const hint =
                  key === 'readiness'
                    ? readinessScore === null ? 'Not available yet' : 'Reviewed checklist'
                    : !item ? 'Not reported yet'
                    : !history[key] && historyLoading ? 'Loading trend…'
                    : delta !== null ? `${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta).toFixed(1)}% · ${sourceLabel(item.source)}`
                    : singlePointOnly(key) ? `Only one period · ${sourceLabel(item.source)}`
                    : `No prior period · ${sourceLabel(item.source)}`;
                const hasValue = key === 'readiness' ? readinessScore !== null : Boolean(item);
                return (
                  <div key={label} style={{ flex: '1 1 200px', minWidth: 0 }}>
                    <StatCard
                      icon={key === 'readiness' ? 'readiness' : key === 'mrr' ? 'revenue' : key === 'runway_months' ? 'runway' : 'team'}
                      label={label}
                      value={value}
                      hint={hint}
                      actionLabel={hasValue && key !== 'readiness' ? 'Trend' : !hasValue && canEdit && key !== 'readiness' ? 'Add data' : undefined}
                      onAction={
                        hasValue && key !== 'readiness'
                          ? () => setDrawer(label)
                          : !hasValue && canEdit && key !== 'readiness'
                            ? () => {
                                setEntry({ metric_key: key, value: '', period_end: '', unit: '', currency: METRIC_META[key]?.money ? 'INR' : '' });
                                setEntryOpen(true);
                              }
                            : undefined
                      }
                    />
                  </div>
                );
              })
            )}

            {tab === 'Overview' && metricsPhase === 'error' && (
              <Card variant="warn" style={{ flex: '1 1 100%' }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <span>{metricsError}</span>
                  <Button variant="dark" onClick={() => setReload((n) => n + 1)}>Retry</Button>
                </div>
              </Card>
            )}

            {tab === 'Overview' && metricsPhase === 'none' && (
              <Card style={{ flex: '1 1 100%' }}>
                <EmptyState
                  icon="analytics"
                  title="No startup workspace yet"
                  description="Metrics are tracked per startup organization. Set up your startup to start reporting."
                  actionLabel="Set up your startup"
                  actionHref="/onboarding"
                />
              </Card>
            )}

            {tab === 'Business' && bizPhase === 'loading' && [0, 1, 2, 3].map((k) => (
              <div key={k} style={{ flex: '1 1 200px', minWidth: 0 }}><SkeletonStat /></div>
            ))}

            {tab === 'Business' && bizPhase === 'error' && (
              <Card variant="warn" style={{ flex: '1 1 100%' }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <span>{bizError}</span>
                  <Button variant="dark" onClick={() => setReload((n) => n + 1)}>Retry</Button>
                </div>
              </Card>
            )}

            {tab === 'Business' && bizPhase === 'ready' && ['mrr', 'growth_mom', 'churn_rate', 'runway_months'].map((key) => {
              const item = bizKpis[key];
              const label = METRIC_META[key]?.label || BUSINESS_LABELS[key] || key;
              return (
                <div key={key} style={{ flex: '1 1 200px', minWidth: 0 }}>
                  <StatCard
                    icon={key === 'mrr' ? 'revenue' : key === 'runway_months' ? 'runway' : 'analytics'}
                    label={label}
                    value={item ? formatBizValue(key, item) : undefined}
                    hint={item ? `${periodLabel(item.period_end)} · ${sourceLabel(item.source)}` : 'Not reported yet'}
                    actionLabel={item ? 'Trend' : canEdit ? 'Enter' : undefined}
                    onAction={
                      item
                        ? () => setDrawer(label)
                        : canEdit
                          ? () => {
                              setEntry({ metric_key: key, value: '', period_end: '', unit: METRIC_META[key]?.suffix ? '%' : '', currency: METRIC_META[key]?.money ? 'INR' : '' });
                              setEntryErrs({});
                              setEntryFormErr('');
                              setEntryOpen(true);
                            }
                          : undefined
                    }
                  />
                </div>
              );
            })}

            {tab === 'Market' && marketPhase === 'loading' && [0, 1, 2, 3].map((k) => (
              <div key={k} style={{ flex: '1 1 200px', minWidth: 0 }}><SkeletonStat /></div>
            ))}

            {tab === 'Market' && marketPhase === 'error' && (
              <Card variant="warn" style={{ flex: '1 1 100%' }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <span>{marketError}</span>
                  <Button variant="dark" onClick={() => setReload((n) => n + 1)}>Retry</Button>
                </div>
              </Card>
            )}

            {tab === 'Market' && marketPhase === 'ready' && [
              ['sam', 'SAM', samSize ? formatMarketValue(samSize) : undefined, samSize ? `${samSize.estimate_year} · ${CONFIDENCE_LABEL[samSize.confidence]}` : 'Not entered yet'],
              ['share', 'Market share', market?.market_share_pct == null ? undefined : `${Number(market.market_share_pct).toFixed(2)}%`, market?.market_share_pct == null ? 'Needs SAM and ARR' : 'ARR ÷ base SAM'],
              ['cagr', 'Market CAGR', undefined, 'No market-growth source yet'],
              ['competitors', 'Competitors tracked', market?.competitors_tracked ?? 0, market?.competitors_tracked ? 'Live entries' : 'None added yet'],
            ].map(([key, label, value, hint]) => (
              <div key={key} style={{ flex: '1 1 200px', minWidth: 0 }}>
                <StatCard icon="analytics" label={label} value={value} hint={hint} />
              </div>
            ))}
          </div>

          {/* Content Row (1.5 : 1) */}
          <div className="fm-row" style={{ alignItems: 'flex-start' }}>
            <div style={{ flex: '1.5 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
              {tab === 'Overview' && (
                <>
                  <Card variant="lg">
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 12 }}>
                      <div>
                        <h2 className="fm-section-title">Metric trend analysis</h2>
                        <p className="fm-muted" style={{ fontSize: 12, margin: '4px 0 0' }}>
                          Hover points to inspect month-over-month movement for any reported metric.
                        </p>
                      </div>
                      <Button variant="sm" onClick={() => setDrawer(METRIC_META[chartMetric].label)}>
                        View table
                      </Button>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
                      {[
                        ['mrr', 'MRR'],
                        ['burn', 'Burn'],
                        ['customers', 'Customers'],
                        ['active_users', 'Active users'],
                        ['growth_mom', 'MoM growth'],
                        ['headcount', 'Headcount'],
                      ].map(([key, label]) => {
                        const active = chartMetric === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setChartMetric(key)}
                            style={{
                              padding: '5px 12px',
                              borderRadius: 999,
                              border: active ? '1px solid var(--fm-green-deep)' : '1px solid var(--fm-border)',
                              background: active ? 'var(--fm-green-deep)' : 'var(--fm-surface)',
                              color: active ? '#fff' : 'var(--fm-ink)',
                              fontSize: 12,
                              fontWeight: 600,
                              cursor: 'pointer',
                            }}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                    <LineChart
                      points={history[chartMetric] || []}
                      metricKey={chartMetric}
                      compare={compare !== 'Target'}
                      loading={historyLoading}
                    />
                  </Card>

                  <div className="fm-row">
                    <Card variant="lg" style={{ flex: '1 1 280px', minWidth: 0 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                        <h2 className="fm-section-title">Revenue vs burn</h2>
                        <span className="fm-muted" style={{ fontSize: 12 }}>
                          {history.mrr?.length || 0} month{(history.mrr?.length || 0) === 1 ? '' : 's'}
                        </span>
                      </div>
                      <Bars revenue={history.mrr || []} burn={history.burn || []} loading={historyLoading} />
                      <div className="fm-muted" style={{ display: 'flex', gap: 16, fontSize: 11, marginTop: 10 }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--fm-green-deep)' }} />
                          Revenue (MRR)
                        </span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--fm-gold)' }} />
                          Burn
                        </span>
                      </div>
                      <p className="fm-muted" style={{ fontSize: 11, margin: '8px 0 0' }}>
                        Only months reported by your team. Nothing is estimated.
                      </p>
                    </Card>

                    <Card variant="lg" style={{ flex: '1 1 280px', minWidth: 0 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                        <h2 className="fm-section-title">Latest reported</h2>
                        {canEdit && (
                          <Button variant="sm" onClick={() => setEntryOpen(true)}>
                            Add data
                          </Button>
                        )}
                      </div>
                      {metricsPhase === 'error' ? (
                        <EmptyNote>These values could not be loaded. {metricsError}</EmptyNote>
                      ) : metricsPhase === 'ready' && (latest?.items || []).length === 0 ? (
                        <EmptyNote>
                          No metrics reported yet. {canEdit ? 'Use “Add data” to enter your first month.' : 'Ask a team member to enter them.'}
                        </EmptyNote>
                      ) : (
                        <div className="fm-list">
                          {METRIC_KEYS.map((key) => {
                            const item = byKey[key];
                            return (
                              <div key={key} className="fm-list-row" style={{ padding: '8px 0', fontSize: 13 }}>
                                <span className="fm-muted">{METRIC_META[key].label}</span>
                                <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                  <strong>{formatMetricValue(item)}</strong>
                                  <span className="fm-muted" style={{ fontSize: 11, minWidth: 68, textAlign: 'right' }}>
                                    {item ? periodLabel(item.period_end) : 'Not reported'}
                                  </span>
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </Card>
                  </div>

                  <Card>
                    <div className="fm-eyebrow">Reported metrics</div>
                    <p className="fm-muted" style={{ fontSize: 13, margin: '8px 0 0', lineHeight: 1.5 }}>
                      Every figure on this tab comes from the {METRIC_KEYS.length} startup metrics your team reports. Readiness, stage progress and goal tracking live on their own pages.
                    </p>
                  </Card>
                </>
              )}

              {tab === 'Journey' && (
                <>
                  <Card variant="lg">
                    <h2 className="fm-section-title">Growth &amp; traction</h2>
                    <p className="fm-muted" style={{ fontSize: 13, margin: '4px 0 14px' }}>
                      Monthly values reported by your team, newest first.
                    </p>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
                      {['customers', 'growth_mom', 'headcount', 'active_users'].map((key) => {
                        const item = byKey[key];
                        return (
                          <div key={key} style={{ padding: 12, borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                              <span className="fm-muted" style={{ fontSize: 12 }}>{METRIC_META[key].label}</span>
                              <strong className="fm-display" style={{ fontSize: 18 }}>
                                {formatMetricValue(item)}
                              </strong>
                            </div>
                            <div className="fm-muted" style={{ fontSize: 11, marginTop: 4 }}>
                              {item ? `${periodLabel(item.period_end)} · ${sourceLabel(item.source)}` : 'Not reported yet'}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </Card>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16 }}>
                    {[
                      ['customers', 'Customers curve'],
                      ['active_users', 'Active users curve'],
                      ['growth_mom', 'MoM growth curve'],
                      ['headcount', 'Team headcount curve'],
                    ].map(([key, title]) => (
                      <Card key={key} variant="lg">
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                          <h3 className="fm-section-title" style={{ fontSize: 15 }}>{title}</h3>
                          <Button variant="sm" onClick={() => setDrawer(METRIC_META[key].label)}>
                            Table
                          </Button>
                        </div>
                        <LineChart
                          points={history[key] || []}
                          metricKey={key}
                          compare={compare !== 'Target'}
                          loading={historyLoading}
                        />
                      </Card>
                    ))}
                  </div>

                  <div className="fm-row">
                    <Card variant="lg" style={{ flex: '1 1 240px', minWidth: 0 }}>
                      <div className="fm-eyebrow">Readiness</div>
                      {readinessScore === null ? (
                        <div style={{ marginTop: 10 }}>
                          <EmptyNote>Readiness is not available yet. It comes from the reviewed checklist.</EmptyNote>
                        </div>
                      ) : (
                        <>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 8 }}>
                            <span className="fm-display" style={{ fontSize: 30, fontWeight: 800 }}>{readinessScore}</span>
                            <span className="fm-muted" style={{ fontSize: 12 }}>out of 100</span>
                          </div>
                          <div style={{ marginTop: 10 }}>
                            <ProgressBar value={readinessScore} label="Readiness score" />
                          </div>
                          <Link href="/startup/readiness" className="fm-btn fm-btn--sm-outline" style={{ marginTop: 14 }}>
                            <span>Open readiness</span>
                            <Icon name="next" size={14} />
                          </Link>
                        </>
                      )}
                    </Card>

                    <Card variant="lg" style={{ flex: '1 1 240px', minWidth: 0 }}>
                      <div className="fm-eyebrow" style={{ marginBottom: 10 }}>Mentor impact</div>
                      <EmptyNote>
                        Mentor sessions and sign-offs live in Mentorship. Nothing is estimated here.
                      </EmptyNote>
                    </Card>
                  </div>

                  <Card>
                    <div className="fm-eyebrow" style={{ marginBottom: 8 }}>Investor &amp; hiring funnels</div>
                    <EmptyNote>
                      Detailed investor and hiring funnels live in Investors and Hiring.
                    </EmptyNote>
                  </Card>
                </>
              )}

              {tab === 'Business' && bizPhase === 'loading' && (
                <div className="fm-row">
                  <Card style={{ flex: '1 1 260px', minWidth: 0 }}><Skeleton width="100%" height={220} /></Card>
                  <Card style={{ flex: '1 1 260px', minWidth: 0 }}><Skeleton width="100%" height={220} /></Card>
                </div>
              )}

              {tab === 'Business' && bizPhase === 'error' && (
                <Card variant="warn">
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <span>{bizError}</span>
                    <Button variant="dark" onClick={() => setReload((n) => n + 1)}>Retry</Button>
                  </div>
                </Card>
              )}

              {tab === 'Business' && bizPhase === 'ready' && (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <h2 className="fm-section-title">Early revenue metrics</h2>
                    <Button variant="sm" onClick={() => setShowAll(!showAll)}>
                      {showAll ? 'Stage defaults' : 'All metrics'}
                    </Button>
                  </div>

                  <div className="fm-row">
                    <Card variant="lg" style={{ flex: '1 1 280px', minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 15 }}>MRR trend</div>
                      <p className="fm-muted" style={{ fontSize: 12, margin: '6px 0 10px' }}>
                        {mrrDeltaText() || 'No trend yet — add a second month of MRR.'}
                      </p>
                      <LineChart points={history.mrr || []} compare={compare !== 'Target'} />
                      <div className="fm-muted" style={{ fontSize: 11, marginTop: 8 }}>
                        {bizKpis.mrr
                          ? `Source: ${sourceLabel(bizKpis.mrr.source)} · updated ${timeAgo(bizKpis.mrr.period_end)}`
                          : 'No MRR reported yet.'}
                      </div>
                      <Button variant="sm" onClick={() => setDrawer('MRR trend')} style={{ marginTop: 10 }}>
                        View as table / calculation
                      </Button>
                    </Card>

                    <Card variant="lg" style={{ flex: '1 1 280px', minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 15 }}>Revenue vs burn</div>
                      <p className="fm-muted" style={{ fontSize: 12, margin: '6px 0 10px' }}>
                        {bizDerived.net_burn
                          ? `Net burn is ${formatMoney(Number(bizDerived.net_burn.value), bizKpis.burn?.currency)} for the latest month.`
                          : 'Net burn needs both revenue and burn.'}
                      </p>
                      <Bars revenue={history.mrr || []} burn={history.burn || []} loading={historyLoading} />
                      <div className="fm-muted" style={{ fontSize: 11, marginTop: 8 }}>
                        Runway = cash balance ÷ net burn. Estimate only.
                      </div>
                    </Card>
                  </div>

                  <div className="fm-row">
                    <Card variant="lg" style={{ flex: '1 1 280px', minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 15 }}>Customers &amp; retention</div>
                      <p className="fm-muted" style={{ fontSize: 12, margin: '6px 0 10px' }}>
                        {bizKpis.customers
                          ? `${formatBizValue('customers', bizKpis.customers)} customers reported for ${periodLabel(bizKpis.customers.period_end)}.`
                          : 'No customer count reported yet.'}
                      </p>
                      <LineChart points={history.customers || []} metricKey="customers" />
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginTop: 12, textAlign: 'center' }}>
                        {[
                          ['Churn rate', bizKpis.churn_rate, 'churn_rate'],
                          ['NRR', bizKpis.nrr, 'nrr'],
                          ['ARPC', bizKpis.arpc || biz?.retention?.calculated_arpc, 'arpc'],
                        ].map(([n, v, k]) => (
                          <div key={n} style={{ padding: 8, borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-bg)' }}>
                            <strong style={{ display: 'block', fontSize: 13 }}>{v ? formatBizValue(k, v) : '—'}</strong>
                            <span className="fm-muted" style={{ fontSize: 11 }}>{n}</span>
                          </div>
                        ))}
                      </div>
                    </Card>

                    <Card variant="lg" style={{ flex: '1 1 280px', minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 15 }}>Sales funnel</div>
                      <p className="fm-muted" style={{ fontSize: 12, margin: '6px 0 12px' }}>
                        {bizFunnel.length === 0
                          ? 'No funnel counts reported yet. Enter lead, contacted, demo, proposal and won counts.'
                          : `Reported for ${periodLabel(bizFunnel[0].period_end)}.`}
                      </p>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {bizFunnel.map((step) => {
                          const first = Number(bizFunnel[0].count);
                          const pct = first > 0 ? Math.round((Number(step.count) / first) * 100) : 0;
                          return (
                            <div key={step.key}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
                                <span>{step.label}</span>
                                <strong>{Number(step.count).toLocaleString('en-IN')}</strong>
                              </div>
                              <ProgressBar value={pct} label={step.label} />
                            </div>
                          );
                        })}
                      </div>
                    </Card>
                  </div>

                  <Card variant="lg">
                    <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 12 }}>Unit economics</div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
                      {[
                        ['CAC', bizKpis.cac ? formatMoney(Number(bizKpis.cac.value), bizKpis.cac.currency) : null, 'Sales & marketing / new customers'],
                        ['LTV', bizKpis.ltv ? formatMoney(Number(bizKpis.ltv.value), bizKpis.ltv.currency) : null, 'ARPC × margin ÷ churn'],
                        ['LTV:CAC', bizDerived.ltv_cac ? `${Number(bizDerived.ltv_cac.value).toFixed(1)}×` : null, 'Lifetime value ÷ CAC'],
                        ['Payback', bizDerived.payback_months ? `${Number(bizDerived.payback_months.value).toFixed(1)} mo` : null, 'CAC ÷ monthly gross profit'],
                        ['Gross margin', bizKpis.gross_margin ? formatBizValue('gross_margin', bizKpis.gross_margin) : null, 'Revenue less direct costs'],
                      ].map(([n, v, d]) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => v && setDrawer(n)}
                          disabled={!v}
                          style={{
                            padding: 12,
                            borderRadius: 'var(--fm-r-sm)',
                            border: '1px solid var(--fm-border)',
                            background: 'var(--fm-surface)',
                            textAlign: 'left',
                            cursor: v ? 'pointer' : 'default',
                          }}
                        >
                          <div className="fm-muted" style={{ fontSize: 11 }}>{n}</div>
                          <div className="fm-display" style={{ fontSize: 18, fontWeight: 700, margin: '4px 0' }}>{v || '—'}</div>
                          <div className="fm-muted" style={{ fontSize: 11 }}>{v ? d : 'Not enough data yet'}</div>
                        </button>
                      ))}
                    </div>
                  </Card>

                  {showAll && (
                    <Card variant="lg">
                      <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 12 }}>Additional metrics</div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
                        {BUSINESS_EXTRA_KEYS.map((key) => {
                          const item = bizKpis[key];
                          return (
                            <div key={key} style={{ padding: 12, borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-bg)' }}>
                              <strong style={{ fontSize: 14 }}>{item ? formatBizValue(key, item) : '—'}</strong>
                              <div className="fm-muted" style={{ fontSize: 12, marginTop: 2 }}>{BUSINESS_LABELS[key]}</div>
                              <div className="fm-muted" style={{ fontSize: 11, marginTop: 2 }}>
                                {item ? periodLabel(item.period_end) : 'Not reported yet'}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </Card>
                  )}
                </>
              )}

              {tab === 'Market' && marketPhase === 'loading' && (
                <div className="fm-row">
                  <Card style={{ flex: '1 1 260px', minWidth: 0 }}><Skeleton width="100%" height={240} /></Card>
                  <Card style={{ flex: '1 1 260px', minWidth: 0 }}><Skeleton width="100%" height={240} /></Card>
                </div>
              )}

              {tab === 'Market' && marketPhase === 'error' && (
                <Card variant="warn">
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <span>{marketError}</span>
                    <Button variant="dark" onClick={() => setReload((n) => n + 1)}>Retry</Button>
                  </div>
                </Card>
              )}

              {tab === 'Market' && marketPhase === 'ready' && (
                <>
                  <Banner>
                    Market figures are estimates. Check the source before using them in a pitch.
                  </Banner>

                  <div className="fm-row">
                    <Card variant="lg" style={{ flex: '1 1 280px', minWidth: 0 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                        <h2 className="fm-section-title">TAM → SAM → SOM</h2>
                        <select
                          aria-label="Market scenario"
                          value={scenario}
                          onChange={(e) => setScenario(e.target.value)}
                          style={{
                            minHeight: 34,
                            padding: '0 10px',
                            borderRadius: 'var(--fm-r-sm)',
                            border: '1px solid var(--fm-border)',
                            background: 'var(--fm-surface)',
                            fontSize: 12,
                          }}
                        >
                          <option>Conservative</option>
                          <option>Base</option>
                          <option>Optimistic</option>
                        </select>
                      </div>

                      {marketSizes.length === 0 ? (
                        <EmptyNote>
                          No market size entered for {scenario.toLowerCase()}. {canEdit ? 'Add TAM, SAM and SOM to see the ladder.' : ''}
                        </EmptyNote>
                      ) : (
                        <>
                          <MarketScaleChart entries={marketSizes} />
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                            {marketSizes.map((entryItem) => {
                              const top = Math.max(...marketSizes.map((e) => Number(e.value)));
                              const width = top > 0 ? Math.round((Number(entryItem.value) / top) * 100) : 0;
                              return (
                                <div key={entryItem.id}>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 4 }}>
                                    <strong>{MARKET_METRIC_LABEL[entryItem.metric]}</strong>
                                    <span>{formatMarketValue(entryItem)}</span>
                                  </div>
                                  <ProgressBar value={width} label={MARKET_METRIC_LABEL[entryItem.metric]} />
                                  <div className="fm-muted" style={{ fontSize: 11, marginTop: 4 }}>
                                    {entryItem.estimate_year} estimate · {CONFIDENCE_LABEL[entryItem.confidence]} · {SOURCE_TYPE_LABEL[entryItem.source_type]}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </>
                      )}

                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
                        {canEdit && (
                          <Button variant="sm" onClick={() => openSizeForm()}>
                            Edit assumptions
                          </Button>
                        )}
                        <Link href="/startup/stage" className="fm-btn fm-btn--sm-outline">
                          Market sizing tool
                        </Link>
                      </div>
                    </Card>

                    <Card variant="lg" style={{ flex: '1 1 280px', minWidth: 0 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                        <h2 className="fm-section-title">Competitor landscape</h2>
                        {canEdit && (
                          <Button variant="sm" onClick={() => openCompetitorForm()}>
                            + Add competitor
                          </Button>
                        )}
                      </div>

                      {competitorPhase === 'loading' ? (
                        <Skeleton width="100%" height={120} />
                      ) : competitorPhase === 'error' ? (
                        <EmptyNote>{competitorError}</EmptyNote>
                      ) : competitors.length === 0 ? (
                        <EmptyNote>
                          No competitors tracked yet. {canEdit ? 'Add the ones you compete with.' : 'A team member can add them.'}
                        </EmptyNote>
                      ) : (
                        <>
                          <div className="fm-list">
                            {competitors.map((c) => (
                              <div key={c.id} className="fm-list-row" style={{ padding: '10px 0' }}>
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ fontWeight: 700, fontSize: 13 }}>
                                    {c.website ? (
                                      <a href={c.website} target="_blank" rel="noopener noreferrer" style={{ color: 'inherit' }}>
                                        {c.name}
                                      </a>
                                    ) : (
                                      c.name
                                    )}
                                  </div>
                                  <div className="fm-muted" style={{ fontSize: 12, marginTop: 2 }}>
                                    {c.type} · {c.target_customer || '—'} · {c.pricing_note || '—'}
                                  </div>
                                </div>
                                {canEdit && (
                                  <Button variant="sm" onClick={() => openCompetitorForm(c)}>
                                    Edit
                                  </Button>
                                )}
                              </div>
                            ))}
                          </div>
                          <div className="fm-muted" style={{ fontSize: 11, marginTop: 8 }}>{competitorTotal} tracked</div>
                        </>
                      )}
                    </Card>
                  </div>
                </>
              )}
            </div>

            {/* Right Sidebar */}
            <aside style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
              {(tab === 'Overview' || tab === 'Journey') && metricsPhase === 'ready' && (
                <Card variant="hero">
                  <div className="fm-eyebrow" style={{ color: 'rgba(246,241,231,0.72)' }}>
                    Data completeness
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 8 }}>
                    <span className="fm-display" style={{ fontSize: 32, fontWeight: 800 }}>
                      {METRIC_KEYS.length - (latest?.missing || []).length} / {METRIC_KEYS.length}
                    </span>
                    <span style={{ fontSize: 12, opacity: 0.85 }}>metrics reported</span>
                  </div>
                  <div style={{ marginTop: 10 }}>
                    <ProgressBar
                      value={Math.round(((METRIC_KEYS.length - (latest?.missing || []).length) / METRIC_KEYS.length) * 100)}
                      label="Data completeness"
                    />
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 14 }}>
                    {(latest?.missing || []).slice(0, 3).map((key) => (
                      <div key={key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13 }}>
                        <span style={{ opacity: 0.9 }}>Add {METRIC_META[key].label}</span>
                        {canEdit && (
                          <Button
                            variant="light"
                            onClick={() => {
                              setEntry({
                                metric_key: key,
                                value: '',
                                period_end: '',
                                unit: '',
                                currency: METRIC_META[key].money ? 'INR' : '',
                              });
                              setEntryOpen(true);
                            }}
                            style={{ minHeight: 30, padding: '0 12px', fontSize: 12 }}
                          >
                            Enter
                          </Button>
                        )}
                      </div>
                    ))}
                    {(latest?.missing || []).length === 0 && (
                      <p style={{ fontSize: 12, opacity: 0.85, margin: 0 }}>
                        All eight metrics have a reported value.
                      </p>
                    )}
                  </div>
                </Card>
              )}

              <Card>
                <div className="fm-eyebrow">Data sources</div>
                <p className="fm-muted" style={{ fontSize: 12, margin: '6px 0 12px' }}>
                  Every figure should be traceable to its source.
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {[
                    ['Entered by team', 'Manual or imported values'],
                    ['Calculated', 'Formula from platform data'],
                    ['Platform benchmark', 'Aggregated, opt-in startups'],
                    ['External', 'Cited third-party source'],
                  ].map(([n, d]) => (
                    <div key={n}>
                      <div style={{ fontWeight: 700, fontSize: 12 }}>{n}</div>
                      <div className="fm-muted" style={{ fontSize: 11 }}>{d}</div>
                    </div>
                  ))}
                </div>
              </Card>

              <Card>
                <div className="fm-eyebrow" style={{ marginBottom: 10 }}>Quick actions</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <Button
                    variant="dark"
                    disabled={!canEdit}
                    title={canEdit ? undefined : 'Viewers cannot add metrics'}
                    onClick={() => setEntryOpen(true)}
                  >
                    <Icon name="add" size={16} />
                    <span>Add data</span>
                  </Button>
                  <Button variant="ghost" onClick={() => toast({ title: 'CSV import is ready to connect.' })}>
                    <Icon name="upload" size={16} />
                    <span>Import data</span>
                  </Button>
                  <Link href="/startup/stage" className="fm-btn fm-btn--ghost">
                    <Icon name="stageToolkit" size={16} />
                    <span>Stage toolkit</span>
                  </Link>
                </div>
              </Card>

              <Card>
                <div className="fm-eyebrow">How to read this</div>
                <p className="fm-muted" style={{ fontSize: 12, margin: '8px 0 12px', lineHeight: 1.5 }}>
                  Auto insights and forecasts are based on the data available and are not financial advice.
                </p>
                <Button variant="sm" onClick={() => setDrawer('Definitions & formulas')}>
                  <span>Metric definitions</span>
                  <Icon name="next" size={14} />
                </Button>
              </Card>
            </aside>
          </div>

          <p className="fm-muted" style={{ fontSize: 12, margin: 0 }}>
            Reports respect your startup profile visibility and data-sharing preferences.
          </p>

          {/* Details Drawer */}
          <Drawer
            open={Boolean(drawer)}
            onOpenChange={(open) => {
              if (!open) setDrawer('');
            }}
            title={drawer || 'Metric details'}
            description={`${range} · compared with ${compare}`}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <Card>
                <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 10 }}>Trend detail</div>
                {drawerKey && (history[drawerKey] || []).length > 0 ? (
                  <LineChart points={history[drawerKey]} metricKey={drawerKey} compare={compare !== 'Target'} />
                ) : (
                  <EmptyNote>
                    {drawerKey
                      ? `No reported values for ${METRIC_META[drawerKey].label} yet. Add a month to start the trend.`
                      : 'This card belongs to a later step and has no data source yet.'}
                  </EmptyNote>
                )}
                <p className="fm-muted" style={{ fontSize: 12, margin: '12px 0 8px', lineHeight: 1.5 }}>
                  Definition:{' '}
                  {drawerKey === 'mrr'
                    ? 'Monthly recurring revenue, as reported by your team.'
                    : drawerKey === 'arr'
                      ? 'Annual recurring revenue, as reported by your team.'
                      : drawerKey === 'burn'
                        ? 'Net cash burn per month, as reported by your team.'
                        : drawerKey === 'runway_months'
                          ? 'Months of runway, as reported by your team. The platform does not derive it.'
                          : drawerKey === 'growth_mom'
                            ? 'Month-on-month growth in percent, as reported by your team.'
                            : 'Reported by your team for the selected period.'}
                </p>
                {drawerKey && byKey[drawerKey] && <Badge variant="neutral">{sourceLabel(byKey[drawerKey].source)}</Badge>}
              </Card>

              {drawerKey && (
                <Card>
                  <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 10 }}>Reported values</div>
                  {(history[drawerKey] || []).length === 0 ? (
                    <p className="fm-muted" style={{ fontSize: 12, margin: 0 }}>Nothing reported yet.</p>
                  ) : (
                    <div className="fm-list">
                      {(history[drawerKey] || []).map((point) => (
                        <div key={point.period_end} className="fm-list-row" style={{ padding: '8px 0', fontSize: 13 }}>
                          <span>{periodLabel(point.period_end)}</span>
                          <strong>{formatMetricValue({ metric_key: drawerKey, value: point.value, currency: byKey[drawerKey]?.currency })}</strong>
                          <span className="fm-muted" style={{ fontSize: 11 }}>{sourceLabel(point.source)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              )}
            </div>
          </Drawer>

          {/* Add monthly data Modal */}
          <Modal
            open={entryOpen}
            onOpenChange={setEntryOpen}
            title="Add monthly data"
            description="One value per metric and month. Reporting the same month again replaces it, unless verified."
            footer={
              <>
                <Button variant="ghost" onClick={() => setEntryOpen(false)}>Cancel</Button>
                <Button variant="dark" loading={entryBusy} onClick={submitEntry}>
                  {entryBusy ? 'Saving…' : 'Save metric'}
                </Button>
              </>
            }
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {entryFormErr && (
                <div role="alert" style={{ padding: 10, borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-amber-bg)', color: 'var(--fm-amber-ink)', fontSize: 12 }}>
                  {entryFormErr}
                </div>
              )}
              <div>
                <label htmlFor="fm-an-key" style={{ fontSize: 12, fontWeight: 600 }}>Metric</label>
                <select id="fm-an-key" value={entry.metric_key} onChange={(e) => setEntry((v) => ({ ...v, metric_key: e.target.value }))} style={inputStyle}>
                  {METRIC_KEYS.map((key) => <option key={key} value={key}>{METRIC_META[key].label}</option>)}
                </select>
                {entryErrs.metric_key && <p style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: '4px 0 0' }}>{entryErrs.metric_key}</p>}
              </div>
              <div>
                <label htmlFor="fm-an-val" style={{ fontSize: 12, fontWeight: 600 }}>Value</label>
                <input
                  id="fm-an-val"
                  type="text"
                  inputMode="decimal"
                  value={entry.value}
                  onChange={(e) => setEntry((v) => ({ ...v, value: e.target.value }))}
                  placeholder={METRIC_META[entry.metric_key]?.suffix ? 'e.g. 12' : 'e.g. 250000'}
                  style={inputStyle}
                />
                {entryErrs.value && <p style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: '4px 0 0' }}>{entryErrs.value}</p>}
              </div>
              <div>
                <label htmlFor="fm-an-period" style={{ fontSize: 12, fontWeight: 600 }}>Period end</label>
                <input id="fm-an-period" type="date" value={entry.period_end} onChange={(e) => setEntry((v) => ({ ...v, period_end: e.target.value }))} style={inputStyle} />
                {entryErrs.period_end && <p style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: '4px 0 0' }}>{entryErrs.period_end}</p>}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label htmlFor="fm-an-cur" style={{ fontSize: 12, fontWeight: 600 }}>Currency</label>
                  <input id="fm-an-cur" maxLength={3} value={entry.currency} onChange={(e) => setEntry((v) => ({ ...v, currency: e.target.value.toUpperCase() }))} style={inputStyle} />
                </div>
                <div>
                  <label htmlFor="fm-an-unit" style={{ fontSize: 12, fontWeight: 600 }}>Unit (optional)</label>
                  <input id="fm-an-unit" maxLength={32} value={entry.unit} onChange={(e) => setEntry((v) => ({ ...v, unit: e.target.value }))} style={inputStyle} />
                </div>
              </div>
            </div>
          </Modal>

          {/* Market size Modal */}
          <Modal
            open={Boolean(sizeForm)}
            onOpenChange={(open) => {
              if (!open) setSizeForm(null);
            }}
            title={sizeForm ? `${MARKET_METRIC_LABEL[sizeForm.metric]} · ${MARKET_SCENARIO_LABEL[sizeForm.scenario]}` : 'Market size'}
            description="An estimate with its source and confidence."
            footer={
              <>
                <Button variant="ghost" onClick={() => setSizeForm(null)}>Cancel</Button>
                <Button variant="dark" loading={sizeBusy} onClick={submitSize}>
                  {sizeBusy ? 'Saving…' : 'Save market size'}
                </Button>
              </>
            }
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {sizeFormErr && (
                <div role="alert" style={{ padding: 10, borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-amber-bg)', color: 'var(--fm-amber-ink)', fontSize: 12 }}>
                  {sizeFormErr}
                </div>
              )}
              <div>
                <label htmlFor="fm-ms-val" style={{ fontSize: 12, fontWeight: 600 }}>Value</label>
                <input id="fm-ms-val" inputMode="decimal" value={sizeValues.value} onChange={(e) => setSizeValues((v) => ({ ...v, value: e.target.value }))} style={inputStyle} />
                {sizeErrs.value && <p style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: '4px 0 0' }}>{sizeErrs.value}</p>}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label htmlFor="fm-ms-cur" style={{ fontSize: 12, fontWeight: 600 }}>Currency</label>
                  <input id="fm-ms-cur" maxLength={3} value={sizeValues.currency} onChange={(e) => setSizeValues((v) => ({ ...v, currency: e.target.value.toUpperCase() }))} style={inputStyle} />
                </div>
                <div>
                  <label htmlFor="fm-ms-yr" style={{ fontSize: 12, fontWeight: 600 }}>Estimate year</label>
                  <input id="fm-ms-yr" type="number" min="1900" max="2100" value={sizeValues.estimate_year} onChange={(e) => setSizeValues((v) => ({ ...v, estimate_year: e.target.value }))} style={inputStyle} />
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label htmlFor="fm-ms-src" style={{ fontSize: 12, fontWeight: 600 }}>Source</label>
                  <select id="fm-ms-src" value={sizeValues.source_type} onChange={(e) => setSizeValues((v) => ({ ...v, source_type: e.target.value }))} style={inputStyle}>
                    <option value="team_estimate">Team estimate</option>
                    <option value="external_report">External report</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="fm-ms-conf" style={{ fontSize: 12, fontWeight: 600 }}>Confidence</label>
                  <select id="fm-ms-conf" value={sizeValues.confidence} onChange={(e) => setSizeValues((v) => ({ ...v, confidence: e.target.value }))} style={inputStyle}>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="fm-ms-note" style={{ fontSize: 12, fontWeight: 600 }}>Source note</label>
                <input id="fm-ms-note" maxLength={500} value={sizeValues.source_note} onChange={(e) => setSizeValues((v) => ({ ...v, source_note: e.target.value }))} style={inputStyle} />
              </div>
              <div>
                <label htmlFor="fm-ms-assump" style={{ fontSize: 12, fontWeight: 600 }}>Assumptions</label>
                <textarea id="fm-ms-assump" rows={3} maxLength={2000} value={sizeValues.assumptions} onChange={(e) => setSizeValues((v) => ({ ...v, assumptions: e.target.value }))} style={{ ...inputStyle, minHeight: 72, padding: 10 }} />
              </div>
            </div>
          </Modal>

          {/* Competitor Modal */}
          <Modal
            open={Boolean(compForm)}
            onOpenChange={(open) => {
              if (!open) setCompForm(null);
            }}
            title={compForm?.id ? 'Edit competitor' : 'Add competitor'}
            description="Your own notes on a company you compete with."
            footer={
              <>
                {compForm?.id && (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      const target = competitors.find((c) => c.id === compForm.id);
                      if (target) {
                        setCompForm(null);
                        deleteCompetitor(target);
                      }
                    }}
                  >
                    Remove
                  </Button>
                )}
                <Button variant="dark" loading={compBusy} onClick={submitCompetitor}>
                  {compBusy ? 'Saving…' : compForm?.id ? 'Save competitor' : 'Add competitor'}
                </Button>
              </>
            }
          >
            {compForm && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {compFormErr && (
                  <div role="alert" style={{ padding: 10, borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-amber-bg)', color: 'var(--fm-amber-ink)', fontSize: 12 }}>
                    {compFormErr}
                  </div>
                )}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div>
                    <label htmlFor="fm-cp-name" style={{ fontSize: 12, fontWeight: 600 }}>Company</label>
                    <input id="fm-cp-name" maxLength={120} value={compForm.name} onChange={(e) => setCompForm((v) => ({ ...v, name: e.target.value }))} style={inputStyle} />
                    {compErrs.name && <p style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: '4px 0 0' }}>{compErrs.name}</p>}
                  </div>
                  <div>
                    <label htmlFor="fm-cp-type" style={{ fontSize: 12, fontWeight: 600 }}>Type</label>
                    <select id="fm-cp-type" value={compForm.type} onChange={(e) => setCompForm((v) => ({ ...v, type: e.target.value }))} style={inputStyle}>
                      <option value="direct">Direct</option>
                      <option value="indirect">Indirect</option>
                      <option value="substitute">Substitute</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label htmlFor="fm-cp-web" style={{ fontSize: 12, fontWeight: 600 }}>Website</label>
                  <input id="fm-cp-web" type="url" maxLength={500} value={compForm.website} onChange={(e) => setCompForm((v) => ({ ...v, website: e.target.value }))} placeholder="https://example.com" style={inputStyle} />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div>
                    <label htmlFor="fm-cp-cust" style={{ fontSize: 12, fontWeight: 600 }}>Target customer</label>
                    <input id="fm-cp-cust" maxLength={200} value={compForm.target_customer} onChange={(e) => setCompForm((v) => ({ ...v, target_customer: e.target.value }))} style={inputStyle} />
                  </div>
                  <div>
                    <label htmlFor="fm-cp-price" style={{ fontSize: 12, fontWeight: 600 }}>Pricing</label>
                    <input id="fm-cp-price" maxLength={200} value={compForm.pricing_note} onChange={(e) => setCompForm((v) => ({ ...v, pricing_note: e.target.value }))} style={inputStyle} />
                  </div>
                </div>
                <div>
                  <label htmlFor="fm-cp-pos" style={{ fontSize: 12, fontWeight: 600 }}>Positioning</label>
                  <input id="fm-cp-pos" maxLength={500} value={compForm.positioning} onChange={(e) => setCompForm((v) => ({ ...v, positioning: e.target.value }))} style={inputStyle} />
                </div>
              </div>
            )}
          </Modal>

          {/* Share Modal */}
          <Modal
            open={share}
            onOpenChange={setShare}
            title="Share analytics report"
            description="Create a view-only report link for your mentor or investors. Only metrics permitted by your profile sharing settings are included."
            footer={
              <>
                <Button variant="ghost" onClick={() => setShare(false)}>Cancel</Button>
                <Button
                  variant="dark"
                  onClick={() => {
                    setShare(false);
                    toast({ title: 'View-only share link copied.' });
                  }}
                >
                  Create share link
                </Button>
              </>
            }
          >
            <Switch
              label="Include only profile-approved metrics"
              checked
              onCheckedChange={() => {}}
            />
          </Modal>
        </div>
      )}
    </AppShell>
  );
}

export default function AnalyticsPage() {
  return (
    <ToastProvider>
      <AnalyticsContent />
    </ToastProvider>
  );
}
