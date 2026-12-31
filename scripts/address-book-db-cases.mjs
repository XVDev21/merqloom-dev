// MILESTONE B1 (Q): the DB proof case list for the address book, for the disposable profile DB runner. Listed, not run here.
// Each case names what the disposable database must show. The runner executes them only on a disposable database with an approved run.
export const addressBookDbCases = [
  { id: 'isolation-read', statement: 'buyer A cannot list buyer B\'s addresses: A\'s signed list shows only A\'s rows' },
  { id: 'isolation-write', statement: 'buyer A cannot edit, delete or set default on an address id that belongs to buyer B: the answer is the uniform 404 and B\'s row is unchanged' },
  { id: 'tampered', statement: 'a tampered assertion changes nothing: 404 and no row is written' },
  { id: 'expired', statement: 'an expired assertion, or one more than 60 s ahead, changes nothing: 404' },
  { id: 'replay', statement: 'a replayed nonce changes nothing on the second use: 404, and the first write stays' },
  { id: 'cap-11th', statement: 'the 11th address is refused: 404, and the book still has 10 rows' },
  { id: 'default-one', statement: 'after add, edit, delete and set default, exactly one default exists whenever any address exists' },
  { id: 'default-delete-refused', statement: 'the default is never deleted, even as the only address: 404, the row stays' },
  { id: 'only-address-delete', statement: 'the only address can be deleted: the book is empty and the invariants hold' },
  { id: 'profile-marker', statement: 'after set-default, exactly one address is marked merqloom_profile and the profile route reads that address' },
  { id: 'profile-cleared-two', statement: 'after the profile clears its address with 2 book addresses (no marker left), list shows exactly one reported default and set default then marks exactly one address' },
  { id: 'list-over-cap', statement: 'a list of a book that already holds more than 10 addresses still answers 200; only adds are refused' },
  { id: 'unavailable', statement: 'a database failure during a write answers 503 and the previous default is restored' },
  { id: 'flag-off', statement: 'with MERQLOOM_ADDRESS_BOOK_PROOF unset every request answers 404 and no row changes' },
]
