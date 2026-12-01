import Chart from "@/components/Chart";
export default function ChartPage() {
  return (
    <div className="stack">
      <div className="page-h"><h1>Chart</h1><p>Candles from stored bars · indicators computed from the same data the engine uses</p></div>
      <div className="panel panel-b"><Chart initialTf="1h" height={560} /></div>
    </div>
  );
}
