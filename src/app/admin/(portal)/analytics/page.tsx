import { loadOrders, loadRefunds, loadSalesLines, loadStockAlerts } from "@/lib/server/admin-data";
import { requireStaff } from "@/lib/server/staff";
import { SalesPanel } from "../SalesPanel";

export const dynamic = "force-dynamic";
export const metadata = { title: "Analytics" };

export default async function Analytics() {
  await requireStaff("view_reports");
  const now = new Date();
  const [orders, lines, alerts, refunds] = await Promise.all([loadOrders({ sinceDays: 30 }), loadSalesLines(30), loadStockAlerts(), loadRefunds(30)]);
  return (
    <>
      <h1>Analytics</h1>
      <p className="adm-note">Sales after refunds, from paid orders. Pending, cancelled and fully refunded orders are not counted.</p>
      <SalesPanel orders={orders} lines={lines} refunds={refunds} alerts={alerts} now={now} days={30} />
    </>
  );
}
