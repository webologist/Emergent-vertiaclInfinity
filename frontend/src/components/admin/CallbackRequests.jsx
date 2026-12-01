import { useCallback, useEffect, useState } from "react";
import { Download, Loader2, PhoneCall, RefreshCcw } from "lucide-react";
import { toast } from "sonner";

const fmt = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "-");

export const CallbackRequests = ({ api, withRefresh }) => {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await withRefresh(() => api.get("/api/admin/callbacks"));
      setRows(data);
    } catch {
      toast.error("Could not load consultation requests.");
    } finally {
      setLoading(false);
    }
  }, [api, withRefresh]);

  useEffect(() => { load(); }, [load]);

  const download = async () => {
    try {
      const res = await withRefresh(() => api.get("/api/admin/callbacks/export.xlsx", { responseType: "blob" }));
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = "consultation-requests.xlsx";
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error("Could not download the Excel file.");
    }
  };

  return (
    <section className="mt-20" data-testid="callback-requests">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <span className="overline">From the consult page</span>
          <h2 className="mt-3 font-display text-3xl font-extrabold tracking-tight">Consultation requests</h2>
        </div>
        <div className="flex gap-2">
          <button onClick={load} className="inline-flex items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-xs font-semibold text-dim hover:text-white" aria-label="Refresh consultation requests">
            <RefreshCcw size={13} /> Refresh
          </button>
          <button onClick={download} className="inline-flex items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-xs font-semibold text-white hover:border-crimson" data-testid="callback-export">
            <Download size={13} /> Excel
          </button>
        </div>
      </div>

      {loading && rows.length === 0 ? (
        <div className="mt-10 flex justify-center"><Loader2 size={20} className="animate-spin text-dim" /></div>
      ) : rows.length === 0 ? (
        <div className="mt-8 flex flex-col items-center gap-3 rounded-2xl border border-dashed border-white/15 py-14 text-center">
          <PhoneCall size={28} className="text-dim" strokeWidth={1.4} />
          <p className="text-sm text-dim">No consultation requests yet.</p>
        </div>
      ) : (
        <div className="mt-8 overflow-x-auto rounded-2xl border border-white/10 bg-surface">
          <table className="w-full min-w-[1000px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-white/10 text-[11px] uppercase tracking-widest text-dim">
                {["Received", "Name", "Industry", "Call me", "Slot (IST)", "WhatsApp", "Email", "Email sent", "Follow-up"].map((h) => (
                  <th key={h} className="whitespace-nowrap bg-elevated px-4 py-3 font-semibold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-white/5 align-top last:border-0">
                  <td className="whitespace-nowrap px-4 py-3 text-xs text-dim">{fmt(r.created_at)}</td>
                  <td className="whitespace-nowrap px-4 py-3 font-semibold">{r.name}</td>
                  <td className="px-4 py-3 text-white/85">{r.industry || "-"}</td>
                  <td className="whitespace-nowrap px-4 py-3">{r.call_phone || "-"}</td>
                  <td className="whitespace-nowrap px-4 py-3">{r.call_date ? `${r.call_date} ${r.call_time || ""}` : "-"}</td>
                  <td className="whitespace-nowrap px-4 py-3">{r.whatsapp_phone || "-"}</td>
                  <td className="px-4 py-3">{r.email || "-"}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-xs text-dim">{r.email ? (r.email_status || "-") : "-"}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-xs text-dim">{r.follow_up || "pending"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
