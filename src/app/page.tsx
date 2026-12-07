import { redirect } from "next/navigation";

/** The app is Ad Researcher: its address opens the research page. */
export default function Home() {
  redirect("/admin/ad-researcher");
}
