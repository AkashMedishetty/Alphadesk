export default function StatCard({ label, value, subValue, icon, trend, color = 'default' }) {
  const colorMap = {
    default: 'border-[var(--color-border-default)]',
    green: 'border-[var(--color-green)]/30',
    red: 'border-[var(--color-red)]/30',
    amber: 'border-[var(--color-amber)]/30',
  };
  const trendColor = trend === 'up' ? 'text-[var(--color-green)]' : trend === 'down' ? 'text-[var(--color-red)]' : 'text-[var(--color-text-dim)]';

  return (
    <div className={`glass rounded-xl p-4 ${colorMap[color]} transition-all duration-300 hover:border-[var(--color-border-bright)]`}>
      <div className="flex items-center justify-between mb-2">
        <span className="text-[var(--color-text-dim)] text-xs font-medium uppercase tracking-wider">{label}</span>
        {icon && <span className="text-lg">{icon}</span>}
      </div>
      <div className={`font-mono text-2xl font-bold ${trendColor}`}>
        {value}
      </div>
      {subValue && (
        <div className="text-[var(--color-text-dim)] text-xs mt-1 font-mono">{subValue}</div>
      )}
    </div>
  );
}
