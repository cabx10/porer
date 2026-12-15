import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Toaster } from "react-hot-toast";
import { LangProvider } from "./i18n";
import { ThemeProvider } from "./theme";
import { AuthProvider, RequireAuth } from "./auth";
import { AdminAuthProvider, RequireAdmin } from "./adminAuth";
import { SocketProvider } from "./socket";
import Layout from "./components/Layout";
import Home from "./pages/Home";
import Search from "./pages/Search";
import ListingDetail from "./pages/ListingDetail";
import ListingForm from "./pages/ListingForm";
import Dashboard from "./pages/Dashboard";
import Messages from "./pages/Messages";
import Profile from "./pages/Profile";
import Support from "./pages/Support";
import Auth from "./pages/Auth";
import ForgotPassword from "./pages/ForgotPassword";
import NotFound from "./pages/NotFound";
import AdminLogin from "./pages/admin/AdminLogin";
import AdminLayout from "./pages/admin/AdminLayout";
import AdminOverview from "./pages/admin/AdminOverview";
import AdminListings from "./pages/admin/AdminListings";
import AdminUsers from "./pages/admin/AdminUsers";
import AdminReports from "./pages/admin/AdminReports";
import AdminTickets from "./pages/admin/AdminTickets";
import AdminAdmins from "./pages/admin/AdminAdmins";
import AdminAuditLogs from "./pages/admin/AdminAuditLogs";

export default function App() {
  return (
    <ThemeProvider>
      <LangProvider>
        <BrowserRouter>
          <AdminAuthProvider>
            <AuthProvider>
              <SocketProvider>
                <Toaster
                  position="top-center"
                  toastOptions={{
                    className: "!rounded-xl !text-sm !shadow-lg dark:!bg-slate-800 dark:!text-slate-100",
                    duration: 3500,
                  }}
                />
                <Routes>
                  {/* Isolated Admin Panel routes */}
                  <Route path="/admin/login" element={<AdminLogin />} />
                  <Route
                    path="/admin"
                    element={
                      <RequireAdmin>
                        <AdminLayout />
                      </RequireAdmin>
                    }
                  >
                    <Route index element={<AdminOverview />} />
                    <Route path="listings" element={<AdminListings />} />
                    <Route path="users" element={<AdminUsers />} />
                    <Route path="reports" element={<AdminReports />} />
                    <Route path="tickets" element={<AdminTickets />} />
                    <Route path="admins" element={<AdminAdmins />} />
                    <Route path="audit-logs" element={<AdminAuditLogs />} />
                    <Route path="*" element={<Navigate to="/admin" replace />} />
                  </Route>

                  {/* Main Site routes */}
                  <Route element={<Layout />}>
                    <Route index element={<Home />} />
                    <Route path="search" element={<Search />} />
                    <Route path="listings/new" element={<RequireAuth><ListingForm /></RequireAuth>} />
                    <Route path="listings/:id" element={<ListingDetail />} />
                    <Route path="listings/:id/edit" element={<RequireAuth><ListingForm /></RequireAuth>} />
                    <Route path="dashboard" element={<RequireAuth><Dashboard /></RequireAuth>} />
                    <Route path="messages" element={<RequireAuth><Messages /></RequireAuth>} />
                    <Route path="support" element={<RequireAuth><Support /></RequireAuth>} />
                    <Route path="profile" element={<RequireAuth><Profile /></RequireAuth>} />
                    <Route path="login" element={<Auth mode="login" />} />
                    <Route path="register" element={<Auth mode="register" />} />
                    <Route path="forgot-password" element={<ForgotPassword />} />
                    <Route path="*" element={<NotFound />} />
                  </Route>
                </Routes>
              </SocketProvider>
            </AuthProvider>
          </AdminAuthProvider>
        </BrowserRouter>
      </LangProvider>
    </ThemeProvider>
  );
}
