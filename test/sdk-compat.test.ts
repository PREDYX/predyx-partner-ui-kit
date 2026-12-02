import { describe, expectTypeOf, it } from 'vitest';
import type { Market as SdkMarket, OrderRequest, TradeRequest } from '@predyxcom/partner-sdk';
import type { Market, OrderInput, TradeInput } from '../src/core/types.ts';

// Checked by `npm run typecheck`: the kit's wire types must stay in line with the SDK's.
describe('kit types vs SDK types', () => {
  it('Market is the same shape both ways', () => {
    expectTypeOf<Market>().toExtend<SdkMarket>();
    expectTypeOf<SdkMarket>().toExtend<Market>();
  });
  it('the handler turns kit inputs into SDK requests by adding externalUserId', () => {
    expectTypeOf<TradeInput & { externalUserId: string }>().toExtend<TradeRequest>();
    expectTypeOf<OrderInput & { externalUserId: string }>().toExtend<OrderRequest>();
  });
});
