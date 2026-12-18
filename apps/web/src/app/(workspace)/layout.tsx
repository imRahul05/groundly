import { WorkspaceRoot } from '@/components/workspace/workspace-root';

/**
 * The workspace lives in the layout so it stays mounted while the URL moves
 * between `/home` and `/chat/<id>`: a streaming answer survives its chat
 * getting an address. The pages below only give those URLs something to match.
 */
export default function WorkspaceLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      <WorkspaceRoot />
      {children}
    </>
  );
}
