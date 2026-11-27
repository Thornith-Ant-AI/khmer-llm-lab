export type AlertChannel = 'email' | 'webhook';
export type AlertTriggerReason = 'loss_deviation' | 'low_gpu_util';

export interface AlertDispatchRequest {
  channel: AlertChannel;
  recipient: string;
  reason: AlertTriggerReason;
  modelLabel: string;
  step: number;
  actualValue: number;
  thresholdValue: number;
  expectedBaseline?: number;
  severity: 'WARNING' | 'CRITICAL';
}

export interface AlertDispatchResponse {
  id: string;
  status: 200 | 202;
  deliveredAt: string;
  latencyMs: number;
  channel: AlertChannel;
  recipient: string;
  reason: AlertTriggerReason;
  severity: 'WARNING' | 'CRITICAL';
  step: number;
  actualValue: number;
  thresholdValue: number;
  payloadPreview: string;
}

export async function dispatchMockAlertNotification(
  req: AlertDispatchRequest
): Promise<AlertDispatchResponse> {
  const latencyMs = Math.round(110 + Math.random() * 170);

  await new Promise<void>((resolve) => {
    window.setTimeout(resolve, latencyMs);
  });

  const now = new Date();
  const deliveredAt = now.toISOString().slice(11, 23);
  const deliveryId = `${req.channel === 'email' ? 'eml' : 'whk'}_${req.step}_${Math.random()
    .toString(36)
    .slice(2, 7)}`;

  const payloadObj =
    req.channel === 'email'
      ? {
          provider: 'smtp-mock-relay',
          to: req.recipient,
          subject: `[${req.severity}] ${req.modelLabel} @ step ${req.step}: ${
            req.reason === 'loss_deviation'
              ? `Loss deviation Δ+${req.actualValue.toFixed(3)}`
              : `GPU SM util dropped to ${req.actualValue.toFixed(1)}%`
          }`,
          step: req.step,
          observed: req.actualValue,
          threshold: req.thresholdValue
        }
      : {
          endpoint: req.recipient,
          event:
            req.reason === 'loss_deviation'
              ? 'training.loss_deviation_exceeded'
              : 'hardware.gpu_utilization_degraded',
          severity: req.severity,
          cluster: req.modelLabel,
          step: req.step,
          observed: req.actualValue,
          threshold: req.thresholdValue,
          expected_baseline: req.expectedBaseline ?? null
        };

  return {
    id: deliveryId,
    status: req.channel === 'email' ? 202 : 200,
    deliveredAt,
    latencyMs,
    channel: req.channel,
    recipient: req.recipient,
    reason: req.reason,
    severity: req.severity,
    step: req.step,
    actualValue: req.actualValue,
    thresholdValue: req.thresholdValue,
    payloadPreview: JSON.stringify(payloadObj, null, 2)
  };
}
