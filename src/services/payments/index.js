import { config, paymentProviderLabel } from '../../config.js';
import mock from './mock.js';
import staticQris from './staticQris.js';
import midtrans from './midtrans.js';
import tripay from './tripay.js';

const providers = { mock, static_qris: staticQris, midtrans, tripay };

export function currentProvider() {
  return providers[config.payment.provider] || mock;
}

export function providerInfo() {
  const p = currentProvider();
  return {
    id: p.id,
    label: paymentProviderLabel,
    auto: Boolean(p.auto),
    timeout_minutes: config.payment.timeoutMinutes,
  };
}

export { providers };
