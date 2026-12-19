// The panel never uses this sign-in code; drop it from the address and history.
history.replaceState(null, '', location.pathname)
