// PREVIEW-BINDING narrowing: a store route that can change a cart is refused only when that cart is protected (in a transfer, or a
// C1 buyer's cart). The cart comes from the route's own parameter or body, or from the payment collection's cart link. A cart that
// cannot be resolved is refused; a body without a usable cart_id is left to native validation; a lookup error goes to next(error).
export type CartOf = (req: any) => Promise<string | null | undefined>
export type Protected = (req: any, cart: string) => Promise<boolean>

export function refuseProtectedCart(cartOf: CartOf, { isProtected }: { isProtected: Protected }, answer: (res: any) => void) {
  return async (req: any, res: any, next: (error?: unknown) => void) => {
    try {
      const cart = await cartOf(req)
      if (cart === undefined) return next()
      if (cart === null) return answer(res)
      if (await isProtected(req, cart)) return answer(res)
      next()
    } catch (error) {
      next(error)
    }
  }
}
