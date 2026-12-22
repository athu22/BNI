import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import { ToastProvider } from './contexts/ToastContext';
import ProtectedRoute from './components/ProtectedRoute';

const Login = lazy(() => import('./pages/Login'));
const SeedAdmin = lazy(() => import('./pages/SeedAdmin'));
const AdminLayout = lazy(() => import('./components/layout/AdminLayout'));
const AdminDashboard = lazy(() => import('./pages/admin/AdminDashboard'));
const Chapters = lazy(() => import('./pages/admin/Chapters'));
const Members = lazy(() => import('./pages/admin/Members'));
const Tables = lazy(() => import('./pages/admin/Tables'));
const Rounds = lazy(() => import('./pages/admin/Rounds'));
const UserManagement = lazy(() => import('./pages/admin/UserManagement'));
const Referrals = lazy(() => import('./pages/admin/Referrals'));
const CaptainDashboard = lazy(() => import('./pages/captain/CaptainDashboard'));
const AttendanceDashboard = lazy(() => import('./pages/attendance/AttendanceDashboard'));

function PageLoader() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <div className="flex flex-col items-center space-y-3">
        <div className="w-10 h-10 border-4 border-bni-red border-t-transparent rounded-full animate-spin" />
        <span className="text-sm font-medium text-gray-500">Loading...</span>
      </div>
    </div>
  );
}

function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <BrowserRouter>
          <Suspense fallback={<PageLoader />}>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route path="/seed" element={<SeedAdmin />} />

              {/* Admin Routes */}
              <Route
                path="/admin"
                element={
                  <ProtectedRoute allowedRoles={['Admin']}>
                    <AdminLayout />
                  </ProtectedRoute>
                }
              >
                <Route index element={<AdminDashboard />} />
                <Route path="chapters" element={<Chapters />} />
                <Route path="members" element={<Members />} />
                <Route path="tables" element={<Tables />} />
                <Route path="rounds" element={<Rounds />} />
                <Route path="users" element={<UserManagement />} />
                <Route path="referrals" element={<Referrals />} />
              </Route>

              {/* Captain Routes */}
              <Route
                path="/captain/*"
                element={
                  <ProtectedRoute allowedRoles={['Captain']}>
                    <CaptainDashboard />
                  </ProtectedRoute>
                }
              />

              {/* Attendance Routes */}
              <Route
                path="/attendance/*"
                element={
                  <ProtectedRoute allowedRoles={['Attendance']}>
                    <AttendanceDashboard />
                  </ProtectedRoute>
                }
              />

              {/* Default redirect to login */}
              <Route path="*" element={<Navigate to="/login" replace />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </ToastProvider>
    </AuthProvider>
  );
}

export default App;
