"use client";
// Once-a-day cinematic intro overlay (see lib/appIntro.ts). Renders nothing itself; the overlay is mounted only on
// the load the <head> boot script marked, and removes itself completely.
import { useEffect } from "react";
import { startAppIntro } from "@/lib/appIntro";

export default function AppIntro() {
  useEffect(() => {
    startAppIntro();
  }, []);
  return null;
}
