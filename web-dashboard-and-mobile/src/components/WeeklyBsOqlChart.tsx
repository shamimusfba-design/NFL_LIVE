import React from 'react';
import { WeeklyQualityRecord } from '../types';
import { isClientDemoSession } from '../data/clientDemo';

/**
 * Weekly BSBD QA / QC vs AQC Performance Trend (from ISO Week 32 to Week 52).
 * Supports both:
 *  - 'OQL' (Graph 1: BSBD QA/QC vs AQC OQL %, 4.50% - 9.50% scale, red commitment at 4.50%)
 *  - 'PASS_RATE' (Graph 2: BSBD QA/QC vs AQC Pass Rate %, 94.0% - 100.0% scale)
 */
export const WeeklyBsOqlChart: React.FC<{
  records: WeeklyQualityRecord[];
  commitment: number;
  compact?: boolean;
  metric?: 'OQL' | 'PASS_RATE';
}> = ({ records, commitment, compact = false, metric = 'OQL' }) => {
  const isPass = metric === 'PASS_RATE';
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const now = new Date();
  const tempUtc = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const dayNum = tempUtc.getUTCDay() || 7;
  tempUtc.setUTCDate(tempUtc.getUTCDate() + 4 - dayNum);

  const validRecords = [...records].filter(r =>
    isPass
      ? (r.bsPassRatePct !== null && r.bsPassRatePct !== undefined) || (r.nflAqcPassRatePct !== null && r.nflAqcPassRatePct !== undefined)
      : (r.bsOqlPct !== null && r.bsOqlPct !== undefined) || (r.nflAqcPct !== null && r.nflAqcPct !== undefined)
  );

  const recordYears = validRecords
    .map(r => {
      const m = r.weekKey.match(/^(\d{4})-W(\d{2})$/);
      return m ? Number(m[1]) : null;
    })
    .filter((y): y is number => y !== null);
  const year = recordYears.length > 0 ? Math.max(...recordYears) : tempUtc.getUTCFullYear();

  const byWeekNo = new Map<number, WeeklyQualityRecord>();
  validRecords.forEach(r => {
    const m = r.weekKey.match(/^(\d{4})-W(\d{2})$/);
    if (m && Number(m[1]) === year) {
      const wNo = Number(m[2]);
      if (wNo >= 32) {
        byWeekNo.set(wNo, r);
      }
    }
  });

  const startWeek = 32;
  const endWeek = 52;

  const slots = Array.from({ length: endWeek - startWeek + 1 }, (_, idx) => {
    const weekNo = startWeek + idx;
    const weekKey = `${year}-W${String(weekNo).padStart(2, '0')}`;
    const rec = byWeekNo.get(weekNo);
    return {
      weekNo,
      weekKey,
      bsVal: isPass ? (rec?.bsPassRatePct ?? null) : (rec?.bsOqlPct ?? null),
      aqcVal: isPass ? (rec?.nflAqcPassRatePct ?? null) : (rec?.nflAqcPct ?? null)
    };
  });

  // Automatically scroll to the right (latest weeks) on load and metric change
  React.useEffect(() => {
    const scrollToEnd = () => {
      if (scrollRef.current) {
        scrollRef.current.scrollLeft = scrollRef.current.scrollWidth;
      }
    };
    scrollToEnd();
    const timer = setTimeout(scrollToEnd, 60);
    return () => clearTimeout(timer);
  }, [records, metric]);

  // Calculate axis bounds & ticks
  let minVal: number;
  let maxVal: number;
  let ticks: number[] = [];

  if (isPass) {
    minVal = 94.0;
    maxVal = 100.0;
    ticks = [94.0, 95.0, 96.0, 97.0, 98.0, 99.0, 100.0];
  } else {
    minVal = 4.5;
    maxVal = 9.5;
    ticks = [4.5, 5.5, 6.5, 7.5, 8.5, 9.5];
  }
  const span = Math.max(0.1, maxVal - minVal);

  const step = compact ? 34 : 40;
  const padL = compact ? 36 : 44;
  const padR = compact ? 68 : 75;
  const top = compact ? 34 : 38;
  const plotH = compact ? 100 : 125;
  const bottom = compact ? 46 : 54;
  const lastSlotX = padL + step * (slots.length - 1);
  const W = lastSlotX + padR;
  const H = top + plotH + bottom;

  const x = (i: number) => padL + i * step;
  const y = (v: number) => top + plotH - ((v - minVal) / span) * plotH;

  const bsPts = slots
    .map((s, i) => (s.bsVal !== null ? { i, v: s.bsVal, weekNo: s.weekNo } : null))
    .filter((p): p is { i: number; v: number; weekNo: number } => p !== null);

  const aqcPts = slots
    .map((s, i) => (s.aqcVal !== null ? { i, v: s.aqcVal, weekNo: s.weekNo } : null))
    .filter((p): p is { i: number; v: number; weekNo: number } => p !== null);

  // Series Styling
  const bsColor = '#0052cc';
  const bsBorder = isPass ? '#d4af37' : 'var(--wb-panel)';
  const aqcColor = isPass ? '#7e22ce' : '#ea580c';
  const aqcBorder = isPass ? '#ea580c' : '#ffffff';

  return (
    <div ref={scrollRef} className="nfl-scroll overflow-x-auto pb-0.5">
      <div className="flex items-center justify-between px-1 mb-1 text-[11px] font-black">
        <div className="flex items-center gap-2">
          <span className="text-[#002D62] dark:text-blue-300 font-extrabold">{isPass ? '🎯 Pass Rate %' : '📉 OQL %'}</span>
          <div className="flex items-center gap-1 text-[10px]">
            <span
              className="inline-block w-2.5 h-2.5 rounded-full"
              style={{
                backgroundColor: bsColor,
                border: isPass ? '1.5px solid #d4af37' : '1.5px solid white'
              }}
            />
            <span style={{ color: 'var(--wb-txt)' }}>BSBD</span>
          </div>

          <div className="flex items-center gap-1 text-[10px]">
            <span
              className="inline-block w-2.5 h-2.5 rotate-45"
              style={{
                backgroundColor: aqcColor,
                border: isPass ? '1.5px solid #ea580c' : '1.5px solid white'
              }}
            />
            <span style={{ color: 'var(--wb-txt)' }}>{isClientDemoSession() ? 'DEMO' : 'NFL'}</span>
          </div>

          <span className={`text-[9.5px] px-1.5 py-0.5 rounded font-bold ${isPass ? 'text-emerald-700 bg-emerald-100 dark:bg-emerald-950/60' : 'text-red-700 bg-red-100 dark:bg-red-950/60'}`}>
            {isPass ? 'Target: 100%' : 'Commitment: 4.5%'}
          </span>
        </div>

        <div className="text-[10px] font-semibold text-slate-400">
          Week 32–52
        </div>
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', minWidth: W, height: H }}>
        {/* Horizontal dashed gridlines & Left Y-axis percentage labels */}
        {ticks.map(t => {
          const yPos = y(t);
          const isMajor = isPass ? (t % 1.0 === 0.0) : (t % 1.0 === 0.5);
          return (
            <g key={`grid-${t}`}>
              <line
                x1={padL - 8}
                x2={lastSlotX + 8}
                y1={yPos}
                y2={yPos}
                stroke="var(--wb-line)"
                strokeWidth={isMajor ? 1 : 0.75}
                strokeDasharray={isMajor ? '3 3' : '2 4'}
                opacity={isMajor ? 0.55 : 0.3}
              />
              <text
                x={padL - 10}
                y={yPos + 3}
                textAnchor="end"
                fontSize={compact ? 8.5 : 9.5}
                fontWeight={isMajor ? 800 : 600}
                fill={isMajor ? 'var(--wb-txt)' : 'var(--wb-muted)'}
              >
                {t.toFixed(isPass ? 0 : 1)}%
              </text>
            </g>
          );
        })}

        {/* Commitment or Benchmark Reference Line */}
        {!isPass && commitment >= minVal && commitment <= maxVal && (
          <g>
            <line
              x1={padL - 8}
              x2={lastSlotX + 8}
              y1={y(commitment)}
              y2={y(commitment)}
              stroke="var(--wb-red)"
              strokeWidth={1.5}
              strokeDasharray="5 3"
            />
            <text
              x={lastSlotX + 10}
              y={y(commitment) + 3}
              textAnchor="start"
              fontSize={9}
              fontWeight={800}
              fill="var(--wb-red)"
            >
              4.5% limit
            </text>
          </g>
        )}

        {isPass && (
          <g>
            <line
              x1={padL - 8}
              x2={lastSlotX + 8}
              y1={y(100.0)}
              y2={y(100.0)}
              stroke="#10b981"
              strokeWidth={1.5}
              strokeDasharray="5 3"
            />
            <text
              x={lastSlotX + 10}
              y={y(100.0) + 3}
              textAnchor="start"
              fontSize={9}
              fontWeight={800}
              fill="#10b981"
            >
              100% target
            </text>
          </g>
        )}

        {/* Bottom axis line */}
        <line
          x1={padL - 8}
          x2={lastSlotX + 8}
          y1={top + plotH}
          y2={top + plotH}
          stroke="var(--wb-line)"
          strokeWidth={1.5}
        />

        {/* Left axis line */}
        <line
          x1={padL - 8}
          x2={padL - 8}
          y1={top}
          y2={top + plotH}
          stroke="var(--wb-line)"
          strokeWidth={1.5}
        />

        {/* Connecting Polylines */}
        {bsPts.length > 1 && (
          <polyline
            fill="none"
            stroke={bsColor}
            strokeWidth={2.5}
            strokeLinejoin="round"
            strokeLinecap="round"
            points={bsPts.map(p => `${x(p.i)},${y(p.v)}`).join(' ')}
          />
        )}
        {aqcPts.length > 1 && (
          <polyline
            fill="none"
            stroke={aqcColor}
            strokeWidth={2.5}
            strokeLinejoin="round"
            strokeLinecap="round"
            points={aqcPts.map(p => `${x(p.i)},${y(p.v)}`).join(' ')}
          />
        )}

        {/* Markers & Value Callout Pills for BSBD QA / QC */}
        {bsPts.map(p => {
          const cx = x(p.i);
          const cy = y(p.v);
          // In Pass Rate mode, BSBD is on top (100% to 98%): callout is ABOVE!
          // In OQL mode, matching user reference chart: Week 32-39 callout is ABOVE, Week 40+ is BELOW!
          const isAbove = isPass ? true : p.weekNo <= 39;
          const boxH = 24;
          const boxW = 15;
          const stemLen = 6;
          let boxY: number;
          if (isAbove) {
            boxY = cy - stemLen - boxH;
            if (boxY < 2) boxY = 2;
          } else {
            boxY = cy + stemLen;
            if (boxY + boxH > top + plotH - 2) {
              boxY = top + plotH - boxH - 2;
            }
          }
          const textCenterY = boxY + boxH / 2;

          return (
            <g key={`bs-pt-${p.i}`}>
              <circle
                cx={cx}
                cy={cy}
                r={isPass ? 5 : 4.5}
                fill={bsColor}
                stroke={bsBorder}
                strokeWidth={isPass ? 2 : 1.5}
              />
              <line
                x1={cx}
                y1={isAbove ? cy - (isPass ? 5 : 4.5) : cy + (isPass ? 5 : 4.5)}
                x2={cx}
                y2={isAbove ? boxY + boxH : boxY}
                stroke={bsColor}
                strokeWidth={1.2}
              />
              <rect
                x={cx - boxW / 2}
                y={boxY}
                width={boxW}
                height={boxH}
                rx={3}
                fill="var(--wb-panel)"
                stroke={bsColor}
                strokeWidth={1.2}
              />
              <text
                x={cx}
                y={textCenterY}
                textAnchor="middle"
                dominantBaseline="central"
                transform={`rotate(-90 ${cx} ${textCenterY})`}
                fontSize={8}
                fontWeight={900}
                fill={bsColor}
              >
                {p.v.toFixed(isPass ? 1 : 2)}%
              </text>
            </g>
          );
        })}

        {/* Markers & Value Callout Pills for AQC */}
        {aqcPts.map(p => {
          const cx = x(p.i);
          const cy = y(p.v);
          // In Pass Rate mode, AQC is lower (96% to 97%): callout is BELOW!
          // In OQL mode, AQC is higher (6.3% to 7.7%): callout is ABOVE!
          const isAbove = isPass ? false : true;
          const boxH = 24;
          const boxW = 15;
          const stemLen = 6;
          let boxY: number;
          if (isAbove) {
            boxY = cy - stemLen - boxH;
            if (boxY < 2) boxY = 2;
          } else {
            boxY = cy + stemLen;
            if (boxY + boxH > top + plotH - 2) {
              boxY = top + plotH - boxH - 2;
            }
          }
          const textCenterY = boxY + boxH / 2;

          return (
            <g key={`aqc-pt-${p.i}`}>
              <polygon
                points={`${cx},${cy - 5} ${cx + 5},${cy} ${cx},${cy + 5} ${cx - 5},${cy}`}
                fill={aqcColor}
                stroke={aqcBorder}
                strokeWidth={1.5}
              />
              <line
                x1={cx}
                y1={isAbove ? cy - 5 : cy + 5}
                x2={cx}
                y2={isAbove ? boxY + boxH : boxY}
                stroke={aqcColor}
                strokeWidth={1.2}
              />
              <rect
                x={cx - boxW / 2}
                y={boxY}
                width={boxW}
                height={boxH}
                rx={3}
                fill="var(--wb-panel)"
                stroke={aqcColor}
                strokeWidth={1.2}
              />
              <text
                x={cx}
                y={textCenterY}
                textAnchor="middle"
                dominantBaseline="central"
                transform={`rotate(-90 ${cx} ${textCenterY})`}
                fontSize={8}
                fontWeight={900}
                fill={aqcColor}
              >
                {p.v.toFixed(isPass ? 1 : 2)}%
              </text>
            </g>
          );
        })}

        {/* X-axis Ticks & Vertical Week Labels (Week - 32 to Week - 52) */}
        {slots.map((s, i) => {
          const cx = x(i);
          const hasData = s.bsVal !== null || s.aqcVal !== null;
          return (
            <g key={`x-tick-${s.weekKey}`}>
              <line
                x1={cx}
                x2={cx}
                y1={top + plotH}
                y2={top + plotH + 5}
                stroke="var(--wb-line)"
                strokeWidth={1.2}
              />
              <line
                x1={cx}
                x2={cx}
                y1={top}
                y2={top + plotH}
                stroke="var(--wb-line)"
                strokeWidth={0.8}
                strokeDasharray="2 4"
                opacity={hasData ? 0.22 : 0.1}
              />
              <text
                x={cx}
                y={top + plotH + 28}
                textAnchor="middle"
                dominantBaseline="central"
                transform={`rotate(-90 ${cx} ${top + plotH + 28})`}
                fontSize={8.5}
                fontWeight={hasData ? 900 : 600}
                fill={hasData ? 'var(--wb-txt)' : 'var(--wb-muted)'}
              >
                W-{s.weekNo}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};
