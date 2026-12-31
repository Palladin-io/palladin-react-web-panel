import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NotificationItem } from "./notifications-api";

const markRead = vi.hoisted(() => vi.fn());
const markAllRead = vi.hoisted(() => vi.fn());
// Deny mutate that immediately resolves so we can assert the onSuccess effects
// (feed invalidation) the page wires up.
const denyMutate = vi.hoisted(() =>
  vi.fn((_input: unknown, opts?: { onSuccess?: () => void }) =>
    opts?.onSuccess?.(),
  ),
);
const approveMutate = vi.hoisted(() =>
  vi.fn((_input: unknown, opts?: { onSuccess?: () => void }) =>
    opts?.onSuccess?.(),
  ),
);
const pendingState = vi.hoisted(() => ({ type: "granular" }));
const denyMcpMutate = vi.hoisted(() => vi.fn());
const pendingRefetch = vi.hoisted(() => vi.fn());
const grantApprovalReview = vi.hoisted(() =>
  vi.fn((grant: unknown) => ({
    data: grant
      ? {
          entryLabel: "GitHub Token",
          reason: "deploy",
          entryRevision: "7",
          fields: [{ id: "password", label: "Password", access: "agent" }],
        }
      : undefined,
  })),
);

const navigateMock = vi.hoisted(() => vi.fn());
const grantHistoryMetadata = vi.hoisted(
  () =>
    new Map([
      [
        '["grant_approved","g2","v1","e2","a2"]',
        { reason: "Deploy production", actorName: "Alice Admin" },
      ],
    ]),
);

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useNavigate: () => navigateMock,
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

// Grant flows are exercised by their own suites — here we only need the barrel
// to resolve so the page renders and wires action buttons.
vi.mock("../grants", async (importOriginal) => ({
  // Keep real formatters + constants (used by NotificationCard); stub only the
  // hooks and dialogs so grant flows are exercised by their own suites.
  ...(await importOriginal<typeof import("../grants")>()),
  // Live org-wide grants panel rendered only on the Grants tab — stubbed to a
  // marker so the tab-switch wiring can be asserted without its own deep mocks.
  OrgGrantsPanel: () => <div data-testid="org-grants-panel" />,
  ApproveGrantDialog: ({
    onConfirm,
  }: {
    onConfirm: (
      policy: { queryLimit: number },
      methods: string[],
      fieldIds: string[],
    ) => void;
  }) => (
    <button
      type="button"
      onClick={() => onConfirm({ queryLimit: 5 }, ["get"], ["password"])}
    >
      confirm approve
    </button>
  ),
  // Stub exposes a confirm button so the page's handleDeny → deny.mutate →
  // onSuccess wiring can be exercised end-to-end.
  DenyGrantDialog: ({
    open,
    onConfirm,
  }: {
    open: boolean;
    onConfirm: (reason: string) => void;
  }) =>
    open ? (
      <button type="button" onClick={() => onConfirm("nope")}>
        confirm deny
      </button>
    ) : null,
  useApproveGrant: () => ({ mutate: approveMutate, isPending: false }),
  usePendingGrants: () => ({
    data: [
      {
        id: "g1",
        type: pendingState.type,
        vaultId: "v1",
        agentId: "a1",
        entryId: "e1",
        encryptedReason: {
          descriptor: {
            binding: { requestedMethods: 2, recipientKeyVersion: 1 },
          },
        },
      },
    ],
    refetch: pendingRefetch,
  }),
  useGrantApprovalReview: grantApprovalReview,
  useOpenedGrantReasons: () => new Map([['["g1","v1","e1","a1"]', { reason: "deploy", ...(pendingState.type === "mcpAccess" ? { mcpScope: { kind: "readOnly" } } : {}) }]]),
  McpAccessReviewDialog: ({ grant }: { grant: { id: string } }) => <div role="dialog" aria-label="MCP access">{grant.id}</div>,
  useDenyMcpRequest: () => ({ mutate: denyMcpMutate, isPending: false }),
  useDenyGrant: () => ({ mutate: denyMutate, isPending: false }),
  useGrantHistoryMetadata: () => grantHistoryMetadata,
}));

vi.mock("../vaults/mcp/use-mcp-server", () => ({ useMcpChangeCounts: (heads: { entryId: string }[]) => Object.fromEntries(heads.map(({ entryId }) => [entryId, 3])) }));
vi.mock("../vaults/mcp/components/mcp-catalog-review-dialog", () => ({
  McpCatalogReviewDialog: ({ vaultId, entryId }: { vaultId: string; entryId: string }) => <div role="dialog" aria-label="Catalog change">{vaultId}/{entryId}</div>,
}));
const submissionsState = vi.hoisted(() => ({
  canReview: false,
  pending: [] as unknown[],
  trashed: [] as unknown[],
  mcp: [] as unknown[],
  deny: vi.fn(),
  restore: vi.fn(),
  opened: vi.fn(),
}));
vi.mock("../submissions", () => ({
  useCanReviewSubmissions: () => submissionsState.canReview,
  useSubmissions: (state: string) => ({
    data: state === "trashed" ? submissionsState.trashed : submissionsState.pending,
  }),
  useSubmissionLabels: (opened: { submissionId: string }[]) => {
    submissionsState.opened(opened.map((item) => item.submissionId));
    return new Map();
  },
  useSubmissionSites: () => new Map(),
  useMcpSubmissionSummaries: () => submissionsState.mcp,
  useDenySubmission: () => ({ mutate: submissionsState.deny, isPending: false }),
  useRestoreSubmission: () => ({ mutate: submissionsState.restore, isPending: false }),
  SubmissionReviewDialog: ({ item }: { item: { submissionId: string } }) => (
    <div role="dialog" aria-label="Submission review">{item.submissionId}</div>
  ),
}));

vi.mock("../agents", async (importOriginal) => ({
  // Keep real AgentAvatar (rendered by NotificationCard); stub the hooks/dialog.
  ...(await importOriginal<typeof import("../agents")>()),
  ApproveAgentDialog: () => null,
  useApproveAgent: () => ({ mutate: vi.fn(), isPending: false }),
  useDeactivateAgent: () => ({ mutate: vi.fn(), isPending: false }),
}));

const items: NotificationItem[] = [
  {
    id: "n1",
    type: "grant_pending",
    category: "actionRequired",
    titleKey: "notifications.grantPending.title",
    metadata: {
      grantId: "g1",
      vaultId: "v1",
      entryId: "e1",
      agentId: "a1",
      agentName: "Deploy Bot",
      entryLabel: "GitHub Token",
      vaultName: "Production",
    },
    occurredAt: "2026-06-15T10:00:00Z",
    readAt: null,
    actionState: "pending",
  },
  {
    id: "n2",
    type: "grant_approved",
    category: "update",
    titleKey: "notifications.grantApproved.title",
    metadata: {
      grantId: "g2",
      vaultId: "v1",
      entryId: "e2",
      agentId: "a2",
      agentName: "Old Bot",
      entryLabel: "SSH Key",
      vaultName: "Legacy",
      actionDeepLink: "/vaults/v1/entries/e2",
    },
    occurredAt: "2026-06-15T09:00:00Z",
    readAt: "2026-06-15T09:05:00Z",
    actionState: null,
  },
  {
    id: "n3",
    type: "agent_approved",
    category: "update",
    titleKey: "notifications.agentApproved.title",
    metadata: {
      agentId: "a3",
      agentName: "CI Runner",
      actionDeepLink: "/agents/a3",
    },
    occurredAt: "2026-06-15T08:00:00Z",
    readAt: "2026-06-15T08:05:00Z",
    actionState: null,
  },
  {
    id: "n4",
    type: "agent_approved",
    category: "update",
    titleKey: "notifications.agentApproved.title",
    metadata: {
      agentId: "a4",
      agentName: "Rogue Bot",
      // Hostile backend value: not a known app route prefix.
      actionDeepLink: "/evil/phish",
    },
    occurredAt: "2026-06-15T07:00:00Z",
    readAt: "2026-06-15T07:05:00Z",
    actionState: null,
  },
];

vi.mock("./notification-queries", async () => {
  const actual = await vi.importActual<typeof import("./notification-queries")>(
    "./notification-queries",
  );
  return {
    ...actual,
    useNotifications: () => ({
      data: { pages: [{ items, nextCursor: null }] },
      isPending: false,
      isError: false,
      hasNextPage: false,
      refetch: vi.fn(),
    }),
    useNotificationsSummary: () => ({
      data: { unreadCount: 1, pendingActionCount: 1 },
    }),
    useMarkNotificationRead: () => ({ mutate: markRead }),
    useMarkAllNotificationsRead: () => ({
      mutate: markAllRead,
      isPending: false,
    }),
  };
});

const directoryState = vi.hoisted(() => ({ nameById: {} as Record<string, string>, required: vi.fn() }));
vi.mock("../../shared/hooks/use-organization-member-directory", () => ({
  useOrganizationMemberDirectory: (_organizationId: string | null, ids: string[], enabled: boolean) => {
    directoryState.required(ids, enabled);
    return { nameById: directoryState.nameById };
  },
}));

const rotationCards = vi.hoisted(() => ({ items: [] as object[] }));
vi.mock("../vaults/rotation/use-key-rotation", async (actual) => ({
  ...await actual<typeof import("../vaults/rotation/use-key-rotation")>(),
  useRotationNotifications: () => rotationCards.items,
}));

import { toast } from "sonner";
import { useMemberSyncStore } from "../vaults/sync/member-sync-store";
import { NotificationCenterPage } from "./notification-center-page";

function renderPage(initialReviewSubmissionId?: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <NotificationCenterPage initialReviewSubmissionId={initialReviewSubmissionId} />
    </QueryClientProvider>,
  );
}

describe("NotificationCenterPage", () => {
  describe("agent submissions", () => {
    const submissionId = "0d0d0d0d-0d0d-4d0d-8d0d-0d0d0d0d0d0d";
    const submission = { submissionId, agentId: "a9", agentName: "Form Bot", submissionKind: 1, entryType: 1, target: {} };
    let original: (typeof items)[number];

    beforeEach(() => {
      original = items[0];
      items[0] = { ...original, id: "s1", type: "submission_pending", metadata: { submissionId } };
      submissionsState.canReview = true;
      submissionsState.pending = [submission];
    });

    afterEach(() => {
      items[0] = original;
      submissionsState.canReview = false;
      submissionsState.pending = [];
      submissionsState.trashed = [];
      submissionsState.deny.mockReset();
      submissionsState.restore.mockReset();
    });

    it("opens the review in the Inbox instead of a separate page", () => {
      renderPage();
      expect(screen.getByText("Form Bot proposed a secret")).toBeInTheDocument();
      expect(screen.queryByText("Submissions")).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Review" }));
      expect(navigateMock).toHaveBeenCalledWith({ to: "/inbox", search: { review: submissionId }, replace: true });
    });

    it("shows a submitted MCP server from its verified payload and opens the same review", () => {
      submissionsState.mcp = [{ submissionId, name: "Analytics", host: "mcp.example.com", toolCount: 12, suggestedVaultId: "v9" }];
      useMemberSyncStore.setState({ vaults: new Map([["v9", { metadata: { name: "Ops" }, entries: new Map() }]]) as never });
      try {
        renderPage();
        const card = screen.getByRole("article", { name: "New MCP server" });
        expect(card).toHaveTextContent("Form Bot proposed an MCP server");
        for (const text of ["ServerAnalytics", "VaultOps", "mcp.example.com", "12 tools"]) expect(card).toHaveTextContent(text);
        fireEvent.click(within(card).getByRole("button", { name: "Review" }));
        expect(navigateMock).toHaveBeenCalledWith({ to: "/inbox", search: { review: submissionId }, replace: true });
      } finally { submissionsState.mcp = []; useMemberSyncStore.getState().clear(); }
    });

    it("renders the review dialog for a deep-linked pending submission only", () => {
      const { unmount } = renderPage(submissionId);
      expect(screen.getByRole("dialog", { name: "Submission review" })).toHaveTextContent(submissionId);
      unmount();
      renderPage("ffffffff-0d0d-4d0d-8d0d-0d0d0d0d0d0d");
      expect(screen.queryByRole("dialog", { name: "Submission review" })).not.toBeInTheDocument();
    });

    it("moves a submission to the trash from its card", () => {
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Deny" }));
      expect(submissionsState.deny).toHaveBeenCalledWith(submissionId, expect.anything());
    });

    it.each(["submission_denied", "submission_resolved"])("restores a trashed submission from its %s History card", (type) => {
      items[0] = { ...original, id: "s2", type, category: "update", actionState: "resolved",
        metadata: { submissionId } };
      submissionsState.pending = [];
      submissionsState.trashed = [{ ...submission, state: "trashed" }];
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Restore" }));
      expect(submissionsState.restore).toHaveBeenCalledWith(submissionId, expect.anything());
    });

    it("opens only the trashed submissions that have a loaded card", () => {
      items[0] = { ...original, id: "s2", type: "submission_denied", category: "update", actionState: null,
        metadata: { submissionId } };
      submissionsState.pending = [];
      submissionsState.trashed = [
        { ...submission, state: "trashed" },
        { ...submission, submissionId: "44442233-4455-4677-8899-aabbccddeeff", state: "trashed" },
      ];
      renderPage();
      expect(submissionsState.opened).toHaveBeenLastCalledWith([submissionId]);
    });

    it("names who decided through the member directory and opens the approved Entry", () => {
      const decidedBy = "33332233-4455-4677-8899-aabbccddeeff";
      directoryState.nameById = { [decidedBy]: "Anna Kowalska" };
      items[0] = { ...original, id: "s3", type: "submission_approved", category: "update", actionState: null,
        metadata: { submissionId, agentId: "a9", submissionKind: "1", decidedBy, vaultId: "v1", entryId: "e1" } };
      submissionsState.pending = [];
      renderPage();
      const card = within(screen.getByRole("article", { name: "Submission approved" }));
      expect(card.getByText("Anna Kowalska")).toBeInTheDocument();
      expect(directoryState.required).toHaveBeenLastCalledWith([decidedBy], true);
      fireEvent.click(card.getByRole("button", { name: "View Entry" }));
      expect(navigateMock).toHaveBeenCalledWith({ to: "/vaults/$vaultId/entries/$entryId", params: { vaultId: "v1", entryId: "e1" } });
    });

    it("offers no decision actions to members who cannot manage access", () => {
      submissionsState.canReview = false;
      renderPage();
      expect(screen.queryByRole("button", { name: "Review" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Deny" })).not.toBeInTheDocument();
    });
  });

  describe("MCP access request", () => {
    beforeEach(() => {
      pendingState.type = "mcpAccess";
      useMemberSyncStore.setState({ vaults: new Map([["v1", { metadata: { name: "Production" }, entries: new Map([["e1", {
        entryId: "e1", corrupt: false, payload: { entryType: "mcp", memberLabel: "Analytics", urlDomain: "mcp.example.com" },
      }]]) }]]) as never });
    });
    afterEach(() => {
      pendingState.type = "granular";
      useMemberSyncStore.getState().clear();
    });

    it("names the server and the requested scope from this device and opens the review", async () => {
      pendingRefetch.mockResolvedValue({ isError: false, data: [{ id: "g1", type: "mcpAccess" }] });
      renderPage();
      const card = screen.getByRole("article", { name: "MCP access request" });
      expect(card).toHaveTextContent("ServerAnalytics");
      expect(card).toHaveTextContent("mcp.example.com");
      expect(card).toHaveTextContent("Read only");
      fireEvent.click(within(card).getByRole("button", { name: "Deny" }));
      expect(denyMcpMutate).toHaveBeenCalledWith({ vaultId: "v1", grantId: "g1" }, expect.anything());
      fireEvent.click(within(card).getByRole("button", { name: "Review" }));
      expect(await screen.findByRole("dialog", { name: "MCP access" })).toHaveTextContent("g1");
    });

    it("shows a waiting tool change with its size and opens the review", () => {
      const original = items[0];
      items[0] = { ...original, type: "mcp_catalog_pending", metadata: { vaultId: "v1", entryId: "e1", changeId: "c1", agentId: "a1" } };
      try {
        renderPage();
        const card = screen.getByRole("article", { name: "Catalog change" });
        expect(card).toHaveTextContent("ServerAnalytics");
        expect(card).toHaveTextContent("VaultProduction");
        expect(card).toHaveTextContent("3 changes");
        expect(within(card).queryByRole("button", { name: "Deny" })).not.toBeInTheDocument();
        fireEvent.click(within(card).getByRole("button", { name: "Review" }));
        expect(screen.getByRole("dialog", { name: "Catalog change" })).toHaveTextContent("v1/e1");
      } finally { items[0] = original; }
    });

    it.each([
      ["mcp_reconnect_required", "Reconnect required", "a1", "Reported by"],
      ["mcp_reconnected", "MCP server reconnected", "a1", "Reconnected by"],
      ["mcp_reconnect_required", "Reconnect required", undefined, "MCP server"],
    ])("shows %s as %s (agent %s) and opens that server", (type, title, agentId, subtitle) => {
      const original = items[0];
      items[0] = { ...original, type, category: "update", actionState: null, metadata: { vaultId: "v1", entryId: "e1", ...(agentId ? { agentId } : {}) } };
      try {
        renderPage();
        const card = screen.getByRole("article", { name: title });
        expect(card).toHaveTextContent("ServerAnalytics");
        expect(card).toHaveTextContent("VaultProduction");
        expect(card).toHaveTextContent(subtitle);
        fireEvent.click(within(card).getByRole("button", { name: "View Entry" }));
        expect(navigateMock).toHaveBeenCalledWith({ to: "/vaults/$vaultId/entries/$entryId", params: { vaultId: "v1", entryId: "e1" } });
      } finally { items[0] = original; }
    });

    it("says so instead of failing when the request was decided on another device", async () => {
      pendingRefetch.mockResolvedValue({ isError: false, data: [] });
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Review" }));
      await waitFor(() => expect(toast.info).toHaveBeenCalledWith("This request was already decided."));
      expect(toast.error).not.toHaveBeenCalled();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("shows the receipt as history and opens its source Sharing tab without approval actions", () => {
    const original = items[0];
    items[0] = { ...original, type: "entry_share_received", category: "update", actionState: null,
      metadata: { shareId: "33332233-4455-4677-8899-aabbccddeeff", vaultId: "v1", entryId: "e1" } };
    try {
      renderPage();
      expect(screen.getByText("Shared copy received")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "View sharing" }));
      expect(navigateMock).toHaveBeenCalledWith({ to: "/vaults/$vaultId/entries/$entryId",
        params: { vaultId: "v1", entryId: "e1" }, search: { tab: "sharing" } });
    } finally { items[0] = original; }
  });

  beforeEach(() => {
    markRead.mockReset();
    markAllRead.mockReset();
    denyMutate.mockClear();
    approveMutate.mockClear();
    pendingState.type = "granular";
    pendingRefetch.mockReset();
    grantApprovalReview.mockClear();
    pendingRefetch.mockResolvedValue({
      data: [
        {
          id: "g1",
        type: pendingState.type,
          vaultId: "v1",
          agentId: "a1",
          entryId: "e1",
          encryptedReason: {
            descriptor: {
              binding: { requestedMethods: 1, recipientKeyVersion: 2 },
            },
          },
        },
      ],
    });
    navigateMock.mockReset();
  });

  it("splits pending action-required into To-do and updates into History", () => {
    renderPage();

    // pending grant request → To-do card: type title + agent in the subtitle
    // (subtitle interpolates the agent name, so match by substring) + entry row
    expect(screen.getByText(/Deploy Bot/)).toBeInTheDocument();
    expect(screen.getByText("GitHub Token")).toBeInTheDocument();
    expect(screen.getByText("deploy")).toBeInTheDocument();

    // an update (grant_approved) drops into History as an immutable log
    expect(screen.getByText(/Old Bot/)).toBeInTheDocument();
    expect(screen.getByText("Deploy production")).toBeInTheDocument();
    expect(screen.getByText("Alice Admin")).toBeInTheDocument();
  });

  it("counts a pending key rotation in the To-do tab", () => {
    renderPage();
    const before = Number(screen.getByRole("tab", { name: /^To-do/ }).textContent?.replace(/\D/g, ""));
    cleanup();
    rotationCards.items = [{
      id: "key-rotation-required", type: "key_rotation_required", category: "actionRequired", titleKey: "key_rotation",
      metadata: { ready: "1", vaults: "Team" }, occurredAt: "2026-12-15T11:00:00Z", readAt: "2026-12-15T11:00:00Z", actionState: "pending",
    }];
    try {
      renderPage();
      expect(screen.getByRole("tab", { name: /^To-do/ })).toHaveTextContent(`To-do${before + 1}`);
    } finally {
      rotationCards.items = [];
    }
  });

  it("keeps a rotation that waits for others visible without counting it", () => {
    renderPage();
    const before = screen.getByRole("tab", { name: /^To-do/ }).textContent;
    cleanup();
    rotationCards.items = [{
      id: "key-rotation-required", type: "key_rotation_required", category: "update", titleKey: "key_rotation",
      metadata: { removed: "Report bot", ready: "0", vaults: "", waitingFor: "Ania" }, occurredAt: "2026-12-15T11:00:00Z", readAt: "2026-12-15T11:00:00Z", actionState: "waiting",
    }];
    try {
      renderPage();
      expect(screen.getByRole("tab", { name: /^To-do/ }).textContent).toBe(before);
      const card = screen.getByRole("article", { name: "Key rotation recommended" });
      expect(card).toHaveTextContent("Waiting for other members");
      expect(card).toHaveTextContent("Ania");
      expect(within(card).getByRole("button", { name: "View status" })).toBeInTheDocument();

      fireEvent.click(screen.getByRole("tab", { name: /^To-do/ }));
      expect(screen.queryByRole("article", { name: "Key rotation recommended" })).not.toBeInTheDocument();
    } finally {
      rotationCards.items = [];
    }
  });

  it("says that nobody can rotate the remaining Vaults instead of reporting progress", () => {
    rotationCards.items = [{
      id: "key-rotation-required", type: "key_rotation_required", category: "actionRequired", titleKey: "key_rotation",
      metadata: { removed: "Build bot", ready: "0", vaults: "", orphaned: "true" }, occurredAt: "", readAt: "1970-01-01T00:00:00.000Z", actionState: "pending",
    }];
    try {
      renderPage();
      const card = screen.getByRole("article", { name: "Key rotation recommended" });
      expect(card).toHaveTextContent("No remaining member has access");
      expect(card).not.toHaveTextContent(/Rotation in progress|Waiting for other|ago|Invalid/);
    } finally {
      rotationCards.items = [];
    }
  });

  it("filters the Inbox down to the key rotation card", () => {
    rotationCards.items = [{
      id: "key-rotation-completed", type: "key_rotation_completed", category: "update", titleKey: "key_rotation",
      metadata: { removed: "Build bot", vaults: "Team" }, occurredAt: "2026-12-15T11:00:00Z", readAt: "2026-12-15T11:00:00Z", actionState: "resolved",
    }];
    try {
      renderPage();
      expect(screen.getByText("GitHub Token")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Type" }));
      fireEvent.click(screen.getByRole("option", { name: "Key rotation" }));

      expect(screen.getByText("Keys rotated")).toBeInTheDocument();
      expect(screen.queryByText("GitHub Token")).not.toBeInTheDocument();
    } finally {
      rotationCards.items = [];
    }
  });

  it.each([
    { category: "actionRequired", actionState: "expired" },
    { category: "futureCategory", actionState: "pending" },
  ])("keeps future or non-pending notifications in History without approval actions: %j", (state) => {
    const original = items[0];
    items[0] = { ...original, ...state };
    try {
      renderPage();
      expect(screen.getByText(/Deploy Bot/)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Deny" })).not.toBeInTheDocument();
    } finally {
      items[0] = original;
    }
  });

  it("does not attach an authenticated reason to mismatched notification coordinates", () => {
    const original = items[0];
    grantHistoryMetadata.set('["grant_approved","g1","v1","e1","a1"]', {
      reason: "history reason",
      actorName: "History Actor",
    });
    items[0] = {
      ...original,
      metadata: {
        ...original.metadata,
        vaultId: "other-vault",
        entryId: "other-entry",
        agentId: "other-agent",
      },
    };

    try {
      renderPage();
      expect(screen.queryByText("deploy")).not.toBeInTheDocument();
      expect(screen.queryByText("history reason")).not.toBeInTheDocument();
    } finally {
      items[0] = original;
      grantHistoryMetadata.delete('["grant_approved","g1","v1","e1","a1"]');
    }
  });

  it("does not attach grant history metadata to another Entry or Agent", () => {
    const original = items[1];
    items[1] = {
      ...original,
      metadata: {
        ...original.metadata,
        entryId: "other-entry",
        agentId: "other-agent",
      },
    };

    try {
      renderPage();
      expect(screen.queryByText("Deploy production")).not.toBeInTheDocument();
      expect(screen.queryByText("Alice Admin")).not.toBeInTheDocument();
    } finally {
      items[1] = original;
    }
  });

  it("retains unsupported pending grants but disables their approval", () => {
    pendingState.type = "future";
    renderPage();
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Deny" })).toBeEnabled();
  });

  it("does not review a newly refetched unsupported request", async () => {
    pendingRefetch.mockResolvedValue({ data: [{ id: "g1", vaultId: "v1", type: "future" }] });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(pendingRefetch).toHaveBeenCalledOnce());
    expect(grantApprovalReview.mock.calls.every(([grant]) => grant === null)).toBe(true);
    expect(approveMutate).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "confirm approve" })).not.toBeInTheDocument();
  });

  it("renders the To-do approve/deny actions for a grant_pending card", () => {
    renderPage();

    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Deny" })).toBeInTheDocument();
  });

  it("refetches the canonical pending grant before approval instead of using stale cache", async () => {
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(pendingRefetch).toHaveBeenCalledOnce();
    fireEvent.click(
      await screen.findByRole("button", { name: "confirm approve" }),
    );

    expect(grantApprovalReview).toHaveBeenCalledWith(
      expect.objectContaining({
        encryptedReason: expect.objectContaining({
          descriptor: expect.objectContaining({
            binding: expect.objectContaining({ recipientKeyVersion: 2 }),
          }),
        }),
      }),
    );

    await waitFor(() =>
      expect(approveMutate).toHaveBeenCalledWith(
        {
          grantId: "g1",
          type: "granular",
          vaultId: "v1",
          agentId: "a1",
          entryId: "e1",
          policy: { queryLimit: 5 },
          methods: ["get"],
          reviewedFieldIds: ["password"],
          reviewedEntryRevision: "7",
          // The cached record carries 2; only the refetched canonical contract carries 1.
          requestedMethods: 1,
        },
        expect.objectContaining({
          onSuccess: expect.any(Function),
          onError: expect.any(Function),
        }),
      ),
    );
    expect(screen.queryByTestId("org-grants-panel")).not.toBeInTheDocument();
  });

  it('shows only a contextual non-mutating "View" link on History cards — no Revoke', () => {
    renderPage();

    // The immutable log card never offers a mutating action inline.
    expect(
      screen.queryByRole("button", { name: /revoke/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /grant again/i }),
    ).not.toBeInTheDocument();

    // Label names the deep-link target: grant_approved → access, agent_approved → agent.
    expect(
      screen.getByRole("button", { name: "View Access" }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: "View Agent" }).length,
    ).toBeGreaterThan(0);
  });

  it('selects the exact grant in the Vault Agents tab and marks read when "View Access" is clicked', () => {
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "View Access" }));

    expect(markRead).toHaveBeenCalledWith("n2");
    // The historical event retains its exact grant, even after expiry.
    expect(navigateMock).toHaveBeenCalledWith({
      to: "/vaults/$vaultId",
      params: { vaultId: "v1" },
      search: { tab: "agents", grant: "g2" },
    });
  });

  it('deep-links to the resource for a non-access "View" (agent)', () => {
    renderPage();

    // n3 (valid /agents/a3) is the first "View Agent" card.
    fireEvent.click(screen.getAllByRole("button", { name: "View Agent" })[0]);

    expect(markRead).toHaveBeenCalledWith("n3");
    expect(navigateMock).toHaveBeenCalledWith({
      to: "/agents/$agentId",
      params: { agentId: "a3" },
    });
  });

  it("ignores a hostile server deep-link and constructs a safe local route from the opaque id", () => {
    renderPage();

    fireEvent.click(screen.getAllByRole("button", { name: "View Agent" })[1]);

    expect(navigateMock).toHaveBeenCalledWith({
      to: "/agents/$agentId",
      params: { agentId: "a4" },
    });
    expect(navigateMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ to: "/evil/phish" }),
    );
    expect(markRead).toHaveBeenCalledWith("n4");
  });

  it("renders the live OrgGrantsPanel on the Grants tab and hides the inbox search", () => {
    renderPage();

    // Inbox feed + its search are visible by default (All tab).
    expect(screen.getByPlaceholderText(/search by agent/i)).toBeInTheDocument();
    expect(screen.queryByTestId("org-grants-panel")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /grants/i }));

    // Grants tab swaps in the live panel and drops the inbox search + log cards.
    expect(screen.getByTestId("org-grants-panel")).toBeInTheDocument();
    expect(
      screen.queryByPlaceholderText(/search by agent/i),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("GitHub Token")).not.toBeInTheDocument();
  });

  it("marks everything read from the header", () => {
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: /mark all as read/i }));

    expect(markAllRead).toHaveBeenCalled();
  });

});
