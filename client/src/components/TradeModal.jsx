import { useState } from 'react';
import { X, AlertTriangle } from 'lucide-react';
import { useTradeStore } from '../stores/tradeStore';
import { useSettingsStore } from '../stores/settingsStore';

export default function TradeModal({ signal, onClose }) {
  const addTrade = useTradeStore(s => s.addTrade);
  const settings = useSettingsStore();

  const isBankNifty = signal.instrument?.toUpperCase().includes('BANKNIFTY');
  const defaultLotSize = isBankNifty ? settings.bankniftyLotSize : settings.niftyLotSize;

  const [lots, setLots] = useState(1);
  const [entry, setEntry] = useState(signal.entry || 0);
  const [target, setTarget] = useState(signal.target || 0);
  const [stopLoss, setStopLoss] = useState(signal.stopLoss || 0);

  const riskPerLot = Math.abs(entry - stopLoss) * defaultLotSize;
  const totalRisk = riskPerLot * lots;
  const riskPct = ((totalRisk / settings.paperCapital) * 100).toFixed(1);
  const rewardPerLot = Math.abs(target - entry) * defaultLotSize;
  const totalReward = rewardPerLot * lots;
  const rrRatio = riskPerLot > 0 ? (rewardPerLot / riskPerLot).toFixed(2) : '∞';
  const brokerage = settings.simulateBrokerage ? settings.brokeragePerOrder * 2 : 0;

  const riskOk = parseFloat(riskPct) <= settings.maxRiskPct;
  const rrOk = parseFloat(rrRatio) >= settings.minRRRatio;

  const handleConfirm = () => {
    addTrade({
      instrument: signal.instrument,
      action: signal.action || 'BUY',
      lots,
      lotSize: defaultLotSize,
      entry,
      target,
      stopLoss,
      direction: signal.direction,
      signalId: signal.id || null,
      brokerage,
      date: new Date().toLocaleString('en-IN', { day: '2-digit', month: 'short' }),
    });
    onClose();
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h3 className="modal-title">📈 Open Paper Trade</h3>
          <button className="modal-close" onClick={onClose}><X size={18} /></button>
        </div>

        <div className="modal-body">
          {/* Instrument */}
          <div className="modal-field">
            <label className="modal-label">Instrument</label>
            <div className="modal-value modal-value--highlight">{signal.instrument}</div>
          </div>

          {/* Direction */}
          <div className="modal-field">
            <label className="modal-label">Direction</label>
            <div className={`modal-value ${signal.direction === 'BULL' ? 'modal-value--green' : 'modal-value--red'}`}>
              {signal.direction} — {signal.action}
            </div>
          </div>

          {/* Price Inputs */}
          <div className="modal-grid-3">
            <div className="modal-field">
              <label className="modal-label">Entry (₹)</label>
              <input
                type="number"
                className="modal-input"
                value={entry}
                onChange={e => setEntry(Number(e.target.value))}
                step="0.5"
              />
            </div>
            <div className="modal-field">
              <label className="modal-label">Target (₹)</label>
              <input
                type="number"
                className="modal-input modal-input--green"
                value={target}
                onChange={e => setTarget(Number(e.target.value))}
                step="0.5"
              />
            </div>
            <div className="modal-field">
              <label className="modal-label">Stop Loss (₹)</label>
              <input
                type="number"
                className="modal-input modal-input--red"
                value={stopLoss}
                onChange={e => setStopLoss(Number(e.target.value))}
                step="0.5"
              />
            </div>
          </div>

          {/* Lots */}
          <div className="modal-field">
            <label className="modal-label">Lots ({defaultLotSize} per lot)</label>
            <div className="modal-lots-row">
              <button className="modal-lot-btn" onClick={() => setLots(Math.max(1, lots - 1))}>−</button>
              <span className="modal-lot-value">{lots}</span>
              <button className="modal-lot-btn" onClick={() => setLots(lots + 1)}>+</button>
            </div>
          </div>

          {/* Risk Summary */}
          <div className="modal-risk-summary">
            <div className="modal-risk-row">
              <span>Total Risk</span>
              <span className={riskOk ? 'modal-value--green' : 'modal-value--red'}>₹{totalRisk.toLocaleString('en-IN')} ({riskPct}%)</span>
            </div>
            <div className="modal-risk-row">
              <span>Total Reward</span>
              <span className="modal-value--green">₹{totalReward.toLocaleString('en-IN')}</span>
            </div>
            <div className="modal-risk-row">
              <span>Risk:Reward</span>
              <span className={rrOk ? 'modal-value--green' : 'modal-value--red'}>1:{rrRatio}</span>
            </div>
            {brokerage > 0 && (
              <div className="modal-risk-row">
                <span>Brokerage</span>
                <span>₹{brokerage}</span>
              </div>
            )}
          </div>

          {/* Warnings */}
          {(!riskOk || !rrOk) && (
            <div className="modal-warning">
              <AlertTriangle size={14} />
              {!riskOk && <span>Risk {riskPct}% exceeds {settings.maxRiskPct}% limit.</span>}
              {!rrOk && <span>RR 1:{rrRatio} below 1:{settings.minRRRatio} minimum.</span>}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button className="modal-btn modal-btn--cancel" onClick={onClose}>Cancel</button>
          <button className="modal-btn modal-btn--confirm" onClick={handleConfirm}>
            Confirm Trade ({lots} lot{lots > 1 ? 's' : ''})
          </button>
        </div>
      </div>
    </div>
  );
}
