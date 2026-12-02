interface MetricCardProps {
  title: string;
  value: string;
  subtitle: string;
  tone?: "normal" | "warn" | "danger" | "good";
}

export function MetricCard({ title, value, subtitle, tone = "normal" }: MetricCardProps) {
  return (
    <section className={`panel metric-card tone-${tone}`}>
      <p className="metric-title">{title}</p>
      <p className="metric-value">{value}</p>
      <p className="metric-subtitle">{subtitle}</p>
    </section>
  );
}
