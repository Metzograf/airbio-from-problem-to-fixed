import { loadS01Context } from "@/lib/data";
import { CaseRoadmapWorkspace } from "@/components/CaseRoadmapWorkspace";

export default function HomePage() {
  const context = loadS01Context();
  return <CaseRoadmapWorkspace context={context} />;
}
