import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function ThemeToggle({ className }: { className?: string }) {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("polex:theme");
      if (saved) document.documentElement.classList.toggle("dark", saved === "dark");
    } catch {
      // Theme persistence is optional in restricted browsing modes.
    }
    setDark(document.documentElement.classList.contains("dark"));
  }, []);

  function toggle() {
    const next = !dark;
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem("polex:theme", next ? "dark" : "light");
    } catch {
      // The current theme still works when storage is unavailable.
    }
    setDark(next);
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      onClick={toggle}
      title={dark ? "Use light theme" : "Use dark theme"}
      aria-label={dark ? "Use light theme" : "Use dark theme"}
      className={cn("text-muted-foreground", className)}
    >
      {dark ? <Sun /> : <Moon />}
    </Button>
  );
}
