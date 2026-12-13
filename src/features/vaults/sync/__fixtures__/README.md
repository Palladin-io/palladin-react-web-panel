These fixtures derive from Palladin-io/palladin-protocol commit
`f0d1563cf04eb790b5b8e3b28f974a6301338100` (CVT-557), sync policy 2.

Two local adaptations match the backend copies: the Member Vault-key wrapper
uses the key-wrapper v1 recipient key kind `memberEncryption`, and, per the
key-wrapper v1 registry `descriptor.absentFields` (protocol commit
`942f3bb9c416f6df8db94fd1c72c81c3602bd93b`), its descriptor omits unselected
scope identifiers and the absent `parentDescriptorHash` instead of carrying
explicit `null`. Vault-v2 envelope descriptors keep their explicit `null` scope
identifiers. Make no other local edits; protocol changes require a new frozen
contract version.
