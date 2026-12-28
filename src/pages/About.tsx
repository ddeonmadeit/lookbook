import { Link } from "react-router-dom";
import { Navbar } from "@/components/Navbar";
import { BottomFade } from "@/components/BottomFade";
import { InstagramStrip } from "@/components/InstagramStrip";
import { useInstagramPosts } from "@/lib/instagram";

const About = () => {
  const posts = useInstagramPosts();
  return (
    <div className="h-full overflow-y-auto overscroll-contain bg-background text-foreground">
      <Navbar sticky={true} glassEffect={true} />

      <main className="pt-20 pb-32">
        <div className="px-6 max-w-2xl mx-auto">
          <h1 className="font-display text-3xl font-bold tracking-[0.2em] uppercase mb-4 text-left text-balance">
            Reject Modernity, Return to Tradition
          </h1>

          <div className="space-y-6 font-body text-sm leading-relaxed text-foreground">
            <p>Knots is about connection</p>
          </div>
        </div>

        {/* Our latest Instagram posts, edge to edge, gliding past; tap any for Instagram. */}
        <InstagramStrip posts={posts} />
      </main>

      {/* Glassmorphism EXPLORE button */}
      <div className="fixed bottom-8 left-0 right-0 flex justify-center z-40 pb-[env(safe-area-inset-bottom)]">
        <Link
          to="/"
          className="px-12 py-4 font-display text-sm font-bold tracking-[0.1em] uppercase bg-background/30 backdrop-blur-xl border border-border/30 rounded-full text-foreground hover:bg-background/50 transition-all duration-300 shadow-lg"
        >
          Explore
        </Link>
      </div>
      <BottomFade />
    </div>
  );
};

export default About;
