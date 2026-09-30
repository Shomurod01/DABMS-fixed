import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '/api',
  headers: { 'Content-Type': 'application/json' },
});

// attach the user's token to every request automatically
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('dabms_token');
    if (token) config.headers.Authorization = `Bearer ${token}`;
    return config;
  },
  (error) => Promise.reject(error)
);

// if the server says the token is invalid, log the user out and redirect to login
api.interceptors.response.use(
  (response) => response,
  (error) => {
    // a wrong password on the login/register forms is also a 401 — that's just a form error,
    // not an expired session, and reloading the page would swallow the error message
    const isAuthForm = /\/auth\/(login|register|forgot-password|reset-password)/.test(error.config?.url || '');
    if (error.response?.status === 401 && !isAuthForm) {
      localStorage.removeItem('dabms_token');
      localStorage.removeItem('dabms_user');
      if (window.location.pathname !== '/login') window.location.href = '/login';
    }
    return Promise.reject(error);
  }
);

export default api;
