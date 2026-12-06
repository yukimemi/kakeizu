import {
  collection,
  query,
  where,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  arrayUnion,
  arrayRemove,
  deleteField,
  getDocs,
} from "firebase/firestore";
import { useEffect, useMemo, useState } from "react";
import { db } from "../firebase";
import type { Tree, TreeRole } from "../types";
import {
  addAccessGrant,
  removeAccessGrant,
  revokeAllGrantsForTree,
} from "./invites";

const COL = "trees";
const EMPTY_TREES: Tree[] = [];

export function useTrees(uid: string | undefined) {
  const q = useMemo(
    () =>
      uid ? query(collection(db, COL), where("memberIds", "array-contains", uid)) : null,
    [uid],
  );
  const [snapshot, setSnapshot] = useState<{ q: typeof q; trees: Tree[] }>();

  useEffect(() => {
    if (!q) return;
    const unsub = onSnapshot(
      q,
      (snap) => {
        // Skip snapshots with pending local writes — they reflect the
        // optimistic local cache, not what's actually on the server. Acting
        // on those would race ahead of dependent subscriptions that go to
        // the server (e.g. persons under a freshly-created tree).
        if (snap.metadata.hasPendingWrites) return;
        const docs = snap.docs.map(
          (d) => ({ id: d.id, ...(d.data() as Omit<Tree, "id">) }) as Tree,
        );
        setSnapshot({ q, trees: docs });
      },
      (err) => {
        console.error("[trees] subscription error", err);
        setSnapshot((prev) => prev?.q === q ? prev : { q, trees: EMPTY_TREES });
      },
    );
    return () => unsub();
  }, [q]);

  const current = snapshot?.q === q ? snapshot : undefined;
  return {
    trees: current?.trees ?? EMPTY_TREES,
    loading: !!q && !current,
  };
}

export async function createTree(
  uid: string,
  name: string,
  creator?: { email?: string | null; displayName?: string | null },
): Promise<string> {
  const memberInfoEntry =
    creator && (creator.email || creator.displayName)
      ? {
          [uid]: {
            email: creator.email ?? "",
            displayName: creator.displayName ?? "",
          },
        }
      : undefined;
  const data: Record<string, unknown> = {
    name,
    ownerId: uid,
    memberIds: [uid],
    memberRoles: { [uid]: "owner" satisfies TreeRole },
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (memberInfoEntry) data.memberInfo = memberInfoEntry;
  const ref = await addDoc(collection(db, COL), data);
  // Record the creator's grant so allowlist cleanup logic can later revoke
  // them if every tree they had access to is gone.
  if (creator?.email) {
    await addAccessGrant(creator.email, ref.id).catch((e) =>
      console.warn("[trees] addAccessGrant failed", e),
    );
  }
  return ref.id;
}

export async function addTreeMember(
  treeId: string,
  memberUid: string,
  role: TreeRole = "editor",
) {
  await updateDoc(doc(db, COL, treeId), {
    memberIds: arrayUnion(memberUid),
    [`memberRoles.${memberUid}`]: role,
    updatedAt: serverTimestamp(),
  });
}

export async function removeTreeMember(treeId: string, memberUid: string) {
  // Capture the email (if known) before we remove the entry, so we can
  // revoke their access grant on this tree.
  const snap = await getDoc(doc(db, COL, treeId));
  const data = snap.data() as Tree | undefined;
  const email = data?.memberInfo?.[memberUid]?.email;
  await updateDoc(doc(db, COL, treeId), {
    memberIds: arrayRemove(memberUid),
    [`memberRoles.${memberUid}`]: deleteField(),
    [`memberInfo.${memberUid}`]: deleteField(),
    updatedAt: serverTimestamp(),
  });
  if (email) {
    await removeAccessGrant(email, treeId).catch((e) =>
      console.warn("[trees] removeAccessGrant failed", e),
    );
  }
}

export async function setTreeMemberRole(
  treeId: string,
  memberUid: string,
  role: TreeRole,
) {
  await updateDoc(doc(db, COL, treeId), {
    [`memberRoles.${memberUid}`]: role,
    updatedAt: serverTimestamp(),
  });
}

export async function updateTreeName(treeId: string, name: string) {
  await updateDoc(doc(db, COL, treeId), {
    name,
    updatedAt: serverTimestamp(),
  });
}

export async function backfillSelfMemberInfo(
  treeId: string,
  uid: string,
  email: string,
  displayName: string,
) {
  await updateDoc(doc(db, COL, treeId), {
    [`memberInfo.${uid}`]: { email, displayName },
    updatedAt: serverTimestamp(),
  });
}

export async function deleteTree(treeId: string) {
  // Cascade delete persons + relationships first
  const personsQ = query(
    collection(db, "persons"),
    where("treeId", "==", treeId),
  );
  const relsQ = query(
    collection(db, "relationships"),
    where("treeId", "==", treeId),
  );
  const [personsSnap, relsSnap] = await Promise.all([
    getDocs(personsQ),
    getDocs(relsQ),
  ]);
  await Promise.all([
    ...personsSnap.docs.map((d) => deleteDoc(d.ref)),
    ...relsSnap.docs.map((d) => deleteDoc(d.ref)),
  ]);
  await deleteDoc(doc(db, COL, treeId));
  await revokeAllGrantsForTree(treeId).catch((e) =>
    console.warn("[trees] revokeAllGrantsForTree failed", e),
  );
}
