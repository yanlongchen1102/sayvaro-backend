import "./globals.css"; import Link from "next/link"; import type { Metadata } from "next";
export const metadata:Metadata={title:"VoxPolish",description:"From rough speech to polished voiceovers."};
export default function Layout({children}:{children:React.ReactNode}){return <html lang="zh-CN"><body><main className="shell"><nav className="nav"><Link className="brand" href="/">Vox<i>Polish</i></Link><div className="navlinks"><Link href="/">Projects</Link><Link href="/voices">My Voices</Link><Link href="/settings">Settings</Link></div></nav>{children}</main></body></html>}
