// App.jsx — หน้าเว็บ React สำหรับ SmartRental
// ติดตั้ง:  npm i ethers   (ใช้ ethers v6)
// ใช้งาน:   วางไฟล์นี้แทน src/App.jsx แล้วแก้ CONTRACT_ADDRESS ด้านล่าง
import { useState, useCallback } from "react";
import { BrowserProvider, Contract, parseEther, formatEther } from "ethers";

const CONTRACT_ADDRESS = "0x32914EaAC5ca20afcAF121a1eE2492599862a92e";

const ABI = [
  "function arbitrator() view returns (address)",
  "function propertyCount() view returns (uint256)",
  "function registerProperty(string name, uint256 monthlyRent, uint256 depositAmount) returns (uint256)",
  "function createAgreement(uint256 propertyId, address tenant, uint64 startDate, uint64 endDate, string terms) returns (uint256)",
  "function confirmAgreement(uint256 id)",
  "function depositSecurity(uint256 id) payable",
  "function payRent(uint256 id) payable",
  "function endAgreement(uint256 id)",
  "function proposeDeduction(uint256 id, uint256 amount, string reason)",
  "function acceptDeduction(uint256 id)",
  "function raiseDispute(uint256 id)",
  "function resolveDispute(uint256 id, uint256 finalDeduction)",
  "function refundDeposit(uint256 id)",
  "function getProperty(uint256 id) view returns (tuple(address owner, string name, uint256 monthlyRent, uint256 depositAmount, bool listed))",
  "function getAgreement(uint256 id) view returns (tuple(uint256 propertyId, address landlord, address tenant, uint64 startDate, uint64 endDate, uint64 endedAt, uint8 status, bool landlordConfirmed, bool tenantConfirmed, uint256 depositHeld, uint256 rentPaidCount, bool deductionProposed, bool deductionAccepted, uint256 deduction, string deductionReason, string terms))",
  "event PropertyRegistered(uint256 indexed propertyId, address indexed owner, uint256 rent, uint256 deposit)",
  "event AgreementCreated(uint256 indexed id, uint256 indexed propertyId, address landlord, address tenant)",
  "event AgreementConfirmed(uint256 indexed id, address by)",
  "event DepositPaid(uint256 indexed id, address tenant, uint256 amount)",
  "event RentPaid(uint256 indexed id, address tenant, uint256 period, uint256 amount)",
  "event AgreementEnded(uint256 indexed id, address by)",
  "event DeductionProposed(uint256 indexed id, uint256 amount, string reason)",
  "event DeductionAccepted(uint256 indexed id)",
  "event DisputeRaised(uint256 indexed id, address by)",
  "event DisputeResolved(uint256 indexed id, uint256 finalDeduction)",
  "event DepositSettled(uint256 indexed id, uint256 toLandlord, uint256 toTenant)",
];

const STATUS = [
  { label: "สร้างสัญญาแล้ว", tone: "#8a6d1d" },
  { label: "ยืนยันครบทั้งสองฝ่าย", tone: "#1d5e8a" },
  { label: "สัญญามีผล", tone: "#1d7a4b" },
  { label: "สิ้นสุดสัญญา", tone: "#555" },
  { label: "อยู่ระหว่างข้อพิพาท", tone: "#a3302a" },
  { label: "คืนเงินประกันแล้ว", tone: "#333" },
];

const EVENT_TEXT = {
  AgreementCreated: () => "สร้างสัญญาเช่า",
  AgreementConfirmed: (a) => `ยืนยันสัญญาโดย ${short(a.by)}`,
  DepositPaid: (a) => `ฝากเงินประกัน ${formatEther(a.amount)} ETH`,
  RentPaid: (a) => `จ่ายค่าเช่างวดที่ ${a.period} (${formatEther(a.amount)} ETH)`,
  AgreementEnded: () => "สิ้นสุดสัญญา",
  DeductionProposed: (a) => `เสนอหัก ${formatEther(a.amount)} ETH: ${a.reason || "ไม่หัก"}`,
  DeductionAccepted: () => "ผู้เช่ายอมรับยอดหัก",
  DisputeRaised: () => "ผู้เช่าโต้แย้งยอดหัก",
  DisputeResolved: (a) => `ผู้ตัดสินกำหนดยอดหัก ${formatEther(a.finalDeduction)} ETH`,
  DepositSettled: (a) =>
    `คืนเงิน: เจ้าของ ${formatEther(a.toLandlord)} / ผู้เช่า ${formatEther(a.toTenant)} ETH`,
};

const short = (addr = "") => `${addr.slice(0, 6)}…${addr.slice(-4)}`;
const same = (a, b) => a && b && a.toLowerCase() === b.toLowerCase();
const toUnix = (d) => Math.floor(new Date(d).getTime() / 1000);
const fmtDate = (s) => new Date(Number(s) * 1000).toLocaleDateString("th-TH");

export default function App() {
  const [account, setAccount] = useState("");
  const [contract, setContract] = useState(null);
  const [arbitrator, setArbitrator] = useState("");
  const [msg, setMsg] = useState(null); // { type: "ok" | "err" | "wait", text }

  const [prop, setProp] = useState({ name: "", rent: "", deposit: "" });
  const [agr, setAgr] = useState({ propertyId: "", tenant: "", start: "", end: "", terms: "" });

  const [lookupId, setLookupId] = useState("");
  const [data, setData] = useState(null); // { id, a, p, history }
  const [deduct, setDeduct] = useState({ amount: "", reason: "" });
  const [finalDeduct, setFinalDeduct] = useState("");

  // ---------- helpers ----------
  const run = useCallback(async (label, fn) => {
    try {
      setMsg({ type: "wait", text: `${label}… กรุณายืนยันใน Wallet` });
      const tx = await fn();
      setMsg({ type: "wait", text: `${label}… รอการยืนยันบนเครือข่าย` });
      await tx.wait();
      setMsg({ type: "ok", text: `${label} สำเร็จ` });
      return true;
    } catch (e) {
      setMsg({ type: "err", text: e.reason || e.shortMessage || e.message });
      return false;
    }
  }, []);

  const connect = async () => {
    if (!window.ethereum) return setMsg({ type: "err", text: "ไม่พบ Wallet (ติดตั้ง MetaMask ก่อน)" });
    const provider = new BrowserProvider(window.ethereum);
    const signer = await provider.getSigner();
    const c = new Contract(CONTRACT_ADDRESS, ABI, signer);
    setAccount(await signer.getAddress());
    setContract(c);
    setArbitrator(await c.arbitrator());
  };

  const load = async (id = lookupId) => {
    try {
      const a = await contract.getAgreement(id);
      const p = await contract.getProperty(a.propertyId);
      const logs = await contract.queryFilter("*", 0);
      const history = logs
        .filter((l) => l.fragment && EVENT_TEXT[l.fragment.name] && l.args[0].toString() === String(id))
        .map((l) => EVENT_TEXT[l.fragment.name](l.args));
      setData({ id: String(id), a, p, history });
      setMsg(null);
    } catch (e) {
      setData(null);
      setMsg({ type: "err", text: "ไม่พบสัญญาเลขที่นี้" });
    }
  };

  const act = async (label, fn) => {
    if (await run(label, fn)) await load(data.id);
  };

  // ---------- actions ----------
  const registerProperty = () =>
    run("ลงทะเบียนทรัพย์สิน", () =>
      contract.registerProperty(prop.name, parseEther(prop.rent), parseEther(prop.deposit))
    );

  const createAgreement = () =>
    run("สร้างสัญญาเช่า", () =>
      contract.createAgreement(agr.propertyId, agr.tenant, toUnix(agr.start), toUnix(agr.end), agr.terms)
    );

  // ---------- derived ----------
  const a = data?.a;
  const isLandlord = a && same(account, a.landlord);
  const isTenant = a && same(account, a.tenant);
  const isArbitrator = same(account, arbitrator);
  const status = a ? Number(a.status) : -1;
  const ended = a && Date.now() / 1000 >= Number(a.endDate);

  return (
    <div className="sr">
      <style>{css}</style>

      <header>
        <div>
          <h1>SmartLiving Rental</h1>
          <p>สัญญาเช่าและเงินประกันบน Blockchain</p>
        </div>
        {account ? (
          <span className="pill">{short(account)}</span>
        ) : (
          <button className="primary" onClick={connect}>เชื่อมต่อ Wallet</button>
        )}
      </header>

      {msg && <div className={`notice ${msg.type}`}>{msg.text}</div>}

      {!account ? (
        <p className="empty">เชื่อมต่อ Wallet เพื่อเริ่มใช้งาน</p>
      ) : (
        <main>
          {/* ---------- เจ้าของห้อง ---------- */}
          <section>
            <h2>ลงทะเบียนห้องเช่า</h2>
            <label>ชื่อห้อง / ที่อยู่
              <input value={prop.name} onChange={(e) => setProp({ ...prop, name: e.target.value })} />
            </label>
            <div className="row">
              <label>ค่าเช่าต่อเดือน (ETH)
                <input value={prop.rent} onChange={(e) => setProp({ ...prop, rent: e.target.value })} />
              </label>
              <label>เงินประกัน (ETH)
                <input value={prop.deposit} onChange={(e) => setProp({ ...prop, deposit: e.target.value })} />
              </label>
            </div>
            <button className="primary" onClick={registerProperty}>ลงทะเบียนห้อง</button>
          </section>

          <section>
            <h2>สร้างสัญญาเช่า</h2>
            <div className="row">
              <label>รหัสห้อง
                <input value={agr.propertyId} onChange={(e) => setAgr({ ...agr, propertyId: e.target.value })} />
              </label>
              <label>Wallet ผู้เช่า
                <input value={agr.tenant} onChange={(e) => setAgr({ ...agr, tenant: e.target.value })} placeholder="0x…" />
              </label>
            </div>
            <div className="row">
              <label>วันเริ่มต้น
                <input type="date" value={agr.start} onChange={(e) => setAgr({ ...agr, start: e.target.value })} />
              </label>
              <label>วันสิ้นสุด
                <input type="date" value={agr.end} onChange={(e) => setAgr({ ...agr, end: e.target.value })} />
              </label>
            </div>
            <label>เงื่อนไขสำคัญ
              <textarea rows={2} value={agr.terms} onChange={(e) => setAgr({ ...agr, terms: e.target.value })} />
            </label>
            <button className="primary" onClick={createAgreement}>สร้างสัญญา</button>
          </section>

          {/* ---------- จัดการสัญญา ---------- */}
          <section className="wide">
            <h2>จัดการสัญญา</h2>
            <div className="row inline">
              <input
                placeholder="เลขที่สัญญา"
                value={lookupId}
                onChange={(e) => setLookupId(e.target.value)}
              />
              <button onClick={() => load()}>เปิดสัญญา</button>
            </div>

            {a && (
              <>
                <div className="summary">
                  <div>
                    <h3>{data.p.name}</h3>
                    <span className="badge" style={{ background: STATUS[status].tone }}>
                      {STATUS[status].label}
                    </span>
                    <span className="role">
                      {isLandlord ? "คุณคือเจ้าของห้อง" : isTenant ? "คุณคือผู้เช่า" : isArbitrator ? "คุณคือผู้ตัดสิน" : "คุณไม่ได้เป็นคู่สัญญา"}
                    </span>
                  </div>
                  <dl>
                    <dt>ระยะเวลา</dt><dd>{fmtDate(a.startDate)} – {fmtDate(a.endDate)}</dd>
                    <dt>ค่าเช่า</dt><dd>{formatEther(data.p.monthlyRent)} ETH / เดือน (จ่ายแล้ว {a.rentPaidCount.toString()} งวด)</dd>
                    <dt>เงินประกันที่ล็อกไว้</dt><dd>{formatEther(a.depositHeld)} ETH จาก {formatEther(data.p.depositAmount)} ETH</dd>
                    <dt>เงื่อนไข</dt><dd>{a.terms || "-"}</dd>
                    {a.deductionProposed && (
                      <>
                        <dt>ยอดที่ขอหัก</dt>
                        <dd>{formatEther(a.deduction)} ETH — {a.deductionReason || "ไม่มีการหัก"}</dd>
                      </>
                    )}
                  </dl>
                </div>

                <div className="actions">
                  {status === 0 && ((isLandlord && !a.landlordConfirmed) || (isTenant && !a.tenantConfirmed)) && (
                    <button className="primary" onClick={() => act("ยืนยันสัญญา", () => contract.confirmAgreement(data.id))}>
                      ยืนยันสัญญา
                    </button>
                  )}
                  {status === 1 && isTenant && (
                    <button className="primary" onClick={() => act("ฝากเงินประกัน", () => contract.depositSecurity(data.id, { value: data.p.depositAmount }))}>
                      ฝากเงินประกัน {formatEther(data.p.depositAmount)} ETH
                    </button>
                  )}
                  {status === 2 && isTenant && (
                    <button className="primary" onClick={() => act("จ่ายค่าเช่า", () => contract.payRent(data.id, { value: data.p.monthlyRent }))}>
                      จ่ายค่าเช่า {formatEther(data.p.monthlyRent)} ETH
                    </button>
                  )}
                  {status === 2 && ended && (isLandlord || isTenant) && (
                    <button onClick={() => act("สิ้นสุดสัญญา", () => contract.endAgreement(data.id))}>
                      สิ้นสุดสัญญา
                    </button>
                  )}
                  {status === 3 && isTenant && a.deductionProposed && !a.deductionAccepted && (
                    <>
                      <button className="primary" onClick={() => act("ยอมรับยอดหัก", () => contract.acceptDeduction(data.id))}>
                        ยอมรับยอดหัก
                      </button>
                      <button className="danger" onClick={() => act("โต้แย้งยอดหัก", () => contract.raiseDispute(data.id))}>
                        โต้แย้ง
                      </button>
                    </>
                  )}
                  {status === 3 && (a.deductionAccepted || (!a.deductionProposed && isTenant)) && (
                    <button className="primary" onClick={() => act("คืนเงินประกัน", () => contract.refundDeposit(data.id))}>
                      คืนเงินประกัน
                    </button>
                  )}
                </div>

                {status === 3 && isLandlord && !a.deductionProposed && (
                  <div className="box">
                    <h3>ตรวจสภาพห้อง</h3>
                    <div className="row">
                      <label>ยอดที่ขอหัก (ETH) ใส่ 0 หากไม่หัก
                        <input value={deduct.amount} onChange={(e) => setDeduct({ ...deduct, amount: e.target.value })} />
                      </label>
                      <label>เหตุผล
                        <input value={deduct.reason} onChange={(e) => setDeduct({ ...deduct, reason: e.target.value })} />
                      </label>
                    </div>
                    <button className="primary" onClick={() => act("บันทึกยอดหัก", () => contract.proposeDeduction(data.id, parseEther(deduct.amount || "0"), deduct.reason))}>
                      ส่งผลการตรวจสภาพ
                    </button>
                  </div>
                )}

                {status === 4 && isArbitrator && (
                  <div className="box">
                    <h3>ตัดสินข้อพิพาท</h3>
                    <label>ยอดหักสุดท้าย (ETH)
                      <input value={finalDeduct} onChange={(e) => setFinalDeduct(e.target.value)} />
                    </label>
                    <button className="primary" onClick={() => act("ตัดสินข้อพิพาท", () => contract.resolveDispute(data.id, parseEther(finalDeduct || "0")))}>
                      บันทึกคำตัดสินและคืนเงิน
                    </button>
                  </div>
                )}

                <h3>ประวัติธุรกรรม</h3>
                <ol className="history">
                  {data.history.map((h, i) => <li key={i}>{h}</li>)}
                </ol>
              </>
            )}
          </section>
        </main>
      )}
    </div>
  );
}

const css = `
.sr{--ink:#1f2a24;--paper:#f6f7f4;--line:#d5dad2;--accent:#1d5c46;
  font-family:"Sarabun","Noto Sans Thai",system-ui,sans-serif;color:var(--ink);
  background:var(--paper);min-height:100vh;padding:24px;max-width:1040px;margin:0 auto;line-height:1.6}
.sr header{display:flex;justify-content:space-between;align-items:center;gap:16px;
  border-bottom:2px solid var(--ink);padding-bottom:16px;margin-bottom:24px}
.sr h1{margin:0;font-size:1.6rem}.sr header p{margin:0;color:#5b665f}
.sr h2{font-size:1.1rem;margin:0 0 12px}.sr h3{font-size:1rem;margin:16px 0 8px}
.sr main{display:grid;grid-template-columns:1fr 1fr;gap:20px}
.sr section{background:#fff;border:1px solid var(--line);border-radius:6px;padding:20px}
.sr section.wide{grid-column:1/-1}
.sr label{display:block;font-size:.9rem;margin-bottom:12px}
.sr input,.sr textarea{display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:8px 10px;
  border:1px solid var(--line);border-radius:4px;font:inherit;background:#fff}
.sr input:focus,.sr textarea:focus,.sr button:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
.sr .row{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.sr .row.inline{grid-template-columns:1fr auto;margin-bottom:16px}
.sr .row.inline input{margin:0}
.sr button{font:inherit;padding:8px 16px;border-radius:4px;border:1px solid var(--ink);background:#fff;color:var(--ink);cursor:pointer}
.sr button.primary{background:var(--accent);border-color:var(--accent);color:#fff}
.sr button.danger{border-color:#a3302a;color:#a3302a}
.sr button:hover{filter:brightness(.95)}
.sr .pill{border:1px solid var(--ink);border-radius:999px;padding:4px 14px;font-family:ui-monospace,monospace}
.sr .notice{padding:10px 14px;border-radius:4px;margin-bottom:20px;border:1px solid}
.sr .notice.ok{background:#e6f3ec;border-color:#1d7a4b}
.sr .notice.err{background:#fbeceb;border-color:#a3302a}
.sr .notice.wait{background:#fff6dc;border-color:#8a6d1d}
.sr .empty{text-align:center;color:#5b665f;padding:48px 0}
.sr .summary{display:grid;grid-template-columns:1fr 2fr;gap:20px}
.sr .summary h3{margin-top:0}
.sr .badge{display:inline-block;color:#fff;padding:2px 10px;border-radius:4px;font-size:.85rem}
.sr .role{display:block;margin-top:8px;font-size:.85rem;color:#5b665f}
.sr dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:4px 16px}
.sr dt{color:#5b665f}.sr dd{margin:0}
.sr .actions{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0}
.sr .box{border:1px dashed var(--line);border-radius:6px;padding:14px;margin-bottom:12px}
.sr .history{margin:0;padding-left:20px}
@media(max-width:720px){.sr main,.sr .summary,.sr .row{grid-template-columns:1fr}}
`;
