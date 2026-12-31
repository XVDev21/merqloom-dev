// MILESTONE B1-U: buyer groups for the order list, over the keys of apps/backend/src/modules/order-state/rules.ts.
// The list shows the group; the order page keeps the exact label. 'retrying' and 'late' are paid and not yet sent, so they are To ship.
export const orderGroups = [
  { id:'to-pay', label:'To pay', keys:['awaiting_payment', 'payment_failed'] },
  { id:'to-ship', label:'To ship', keys:['paid_sending', 'retrying', 'confirmed', 'preparing', 'supplier_problem', 'late'] },
  { id:'to-receive', label:'To receive', keys:['partly_shipped', 'shipped', 'partly_delivered'] },
  { id:'completed', label:'Completed', keys:['delivered'] },
  { id:'cancelled', label:'Cancelled', keys:['cancelled'] },
  { id:'returns', label:'Returns and refunds', keys:['partly_refunded', 'refunded'] },
]

export const groupOf = (key:string) => orderGroups.find(group => group.keys.includes(key))
