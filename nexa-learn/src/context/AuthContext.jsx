// src/context/AuthContext.jsx
import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
} from "react";
import axios from "axios";
import { Capacitor } from "@capacitor/core";
import { App as CapacitorApp } from "@capacitor/app";
import { Browser } from "@capacitor/browser";

export const AuthContext = createContext();

const API_URL = import.meta.env.VITE_MAIN_URL || "http://localhost:5000";

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [oauthError, setOauthError] = useState(null);

  const completeTokenLogin = useCallback(async (token) => {
    if (!token) return { success: false, error: "Missing auth token" };
    try {
      const { data } = await axios.get(`${API_URL}/api/v2/auth/profile`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      localStorage.setItem("token", token);
      setOauthError(null);
      setUser({ ...data, token });
      return { success: true };
    } catch (error) {
      localStorage.removeItem("token");
      setUser(null);
      return {
        success: false,
        error: error.response?.data?.message || "Google login failed",
      };
    }
  }, []);

  /* ================= RESTORE SESSION ================= */
  useEffect(() => {
    const restoreSession = async () => {
      const token = localStorage.getItem("token");
      if (token) {
        await completeTokenLogin(token);
      }
      setAuthReady(true);
    };

    restoreSession();
  }, [completeTokenLogin]);

  /* ================= CAPACITOR DEEP LINK GOOGLE AUTH ================= */
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    let listenerHandle = null;
    CapacitorApp.addListener("appUrlOpen", async ({ url }) => {
      if (!url || !url.startsWith("app.nexalearn.bca://google-auth")) return;

      try {
        await Browser.close();
      } catch {
        // Browser may already be closed by the user
      }

      try {
        const parsed = new URL(url);
        const token = parsed.searchParams.get("token");
        const err = parsed.searchParams.get("error");

        if (token) {
          const result = await completeTokenLogin(token);
          if (!result.success) {
            setOauthError(result.error || "Google login failed");
          }
        } else {
          setOauthError(
            err === "cancelled"
              ? "Google login was cancelled."
              : "Google login failed. Please try again."
          );
        }
      } catch {
        setOauthError("Failed to process Google login response.");
      }
    }).then((handle) => {
      listenerHandle = handle;
    });

    return () => {
      listenerHandle?.remove();
    };
  }, [completeTokenLogin]);

  /* ================= EMAIL LOGIN ================= */
  const signIn = useCallback(async ({ email, password }) => {
    try {
      const { data } = await axios.post(`${API_URL}/api/v2/auth/login`, {
        email,
        password,
      });

      setUser(data);
      localStorage.setItem("token", data.token);
      return { success: true };
    } catch (error) {
      return {
        success: false,
        error: error.response?.data?.message || "Login failed",
      };
    }
  }, []);

  /* ================= GOOGLE LOGIN ================= */
  const signInWithGoogle = useCallback(async (token, userInfo) => {
    try {
      const { data } = await axios.post(`${API_URL}/api/v2/auth/google`, {
        token,
        userInfo,
      });

      setUser(data);
      localStorage.setItem("token", data.token);
      return { success: true };
    } catch (error) {
      return {
        success: false,
        error: error.response?.data?.message || "Google login failed",
      };
    }
  }, []);

  /* ================= SIGNUP ================= */
  const signUp = useCallback(async ({ email, password, full_name, studentId }) => {
    try {
      const { data } = await axios.post(`${API_URL}/api/v2/auth/register`, {
        full_name,
        email,
        studentId,
        password,
      });

      setUser(data);
      localStorage.setItem("token", data.token);
      return { success: true };
    } catch (error) {
      return {
        success: false,
        error: error.response?.data?.message || "Registration failed",
      };
    }
  }, []);

  const signOut = async () => {
    localStorage.removeItem("token");
    setUser(null);
  };

  /* ================= MARK TOPIC AS LEARNED ================= */
  const markTopicAsLearned = useCallback(
    async (semester, subject, unit, topic) => {
      if (!user) return;

      const currentProgress = JSON.parse(JSON.stringify(user.progress || {}));
      
      if (!currentProgress[semester]) currentProgress[semester] = {};
      if (!currentProgress[semester][subject]) currentProgress[semester][subject] = {};
      if (!currentProgress[semester][subject][unit])
        currentProgress[semester][subject][unit] = [];

      const trimmedTopic = topic.trim();
      if (!currentProgress[semester][subject][unit].includes(trimmedTopic)) {
        currentProgress[semester][subject][unit].push(trimmedTopic);

        try {
          const config = {
            headers: {
              Authorization: `Bearer ${user.token}`,
            },
          };
          await axios.put(
            `${API_URL}/api/v2/auth/progress`,
            { progress: currentProgress },
            config
          );
          
          setUser(prev => ({ ...prev, progress: currentProgress }));
        } catch (error) {
          console.error("Error updating progress:", error);
        }
      }
    },
    [user]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        oauthError,
        setOauthError,
        signIn,
        signInWithGoogle,
        signUp,
        signOut,
        markTopicAsLearned,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
