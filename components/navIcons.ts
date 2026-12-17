import {
  ArrowLeftRight, Bell, Bookmark, BookUser, BriefcaseBusiness, CalendarOff, ChartLine, ClipboardList, Clock, Compass, Copy,
  FileText, FolderOpen, GraduationCap, HeartPulse, House, Image, Inbox, LayoutDashboard, LifeBuoy, ListChecks, NotebookPen, Radio,
  Receipt, Recycle, Ruler, Settings, Smartphone, Target, Ticket, TreePalm, Trophy, Users, Wallet, type LucideIcon
} from "lucide-react";

// One thin line icon per sidebar link (2026-12-09, admin UI fix 3), keyed by href so the layouts' menu lists stay as they
// are. A link not listed here falls back to the emoji its layout passes.
export const NAV_ICONS: Record<string, LucideIcon> = {
  "/admin": LayoutDashboard,
  "/admin/analytics": ChartLine,
  "/admin/leaderboard": Trophy,
  "/admin/work-reports": NotebookPen,
  "/admin/performance-report": ClipboardList,
  "/admin/leads": Target,
  "/admin/lead-transfers": ArrowLeftRight,
  "/coordinator": Compass,
  "/admin/teams": Users,
  "/admin/project-rules": Ruler,
  "/admin/project-assets": FolderOpen,
  "/admin/meta-datasets": Radio,
  "/admin/personal-visits": Bookmark,
  "/admin/legacy-numbers": BookUser,
  "/admin/duplicate-leads": Copy,
  "/admin/positive-junk": Recycle,
  "/admin/ni-review": ListChecks,
  "/admin/employees": BriefcaseBusiness,
  "/admin/employee-requests": Inbox,
  "/admin/leave": TreePalm,
  "/hr/attendance": Clock,
  "/payroll/expenses": Receipt,
  "/admin/posts": Image,
  "/admin/notifications": Bell,
  "/admin/tickets": Ticket,
  "/admin/settings": Settings,
  "/admin/non-working-days": CalendarOff,
  "/admin/system-health": HeartPulse,
  "/admin/backup-status": LifeBuoy,
  "/hr": House,
  "/hr/candidates": GraduationCap,
  "/hr/documents": FileText,
  "/hr/salary": Wallet,
  "/hr/sim-assignments": Smartphone,
  "/hr/posts": Image,
  "/payroll": House,
  "/payroll/salary": Wallet,
  "/payroll/posts": Image
};
