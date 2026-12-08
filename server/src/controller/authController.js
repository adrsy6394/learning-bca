import jwt from "jsonwebtoken";
import User from "../models/User.js";
import { OAuth2Client } from "google-auth-library";
import crypto from "crypto";

const generateToken = (id) => {
  return jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: "30d",
  });
};

const formatAuthResponse = (user) => ({
  _id: user._id,
  full_name: user.full_name,
  email: user.email,
  studentId: user.studentId,
  profileImage: user.profileImage,
  progress: user.progress,
  role: user.role,
  token: generateToken(user._id),
});

async function findOrCreateGoogleUser({ email, name, picture }) {
  let user = await User.findOne({ email });
  let isNew = false;

  if (!user) {
    const dummyPassword = crypto.randomBytes(16).toString("hex");
    const generatedStudentId = `G-${Date.now()}`;

    user = await User.create({
      full_name: name || email.split("@")[0],
      email,
      studentId: generatedStudentId,
      password: dummyPassword,
      profileImage: picture,
    });
    isNew = true;
  }

  return { user, isNew };
}

function getGoogleCallbackUri(req) {
  if (process.env.GOOGLE_CALLBACK_URL) {
    return process.env.GOOGLE_CALLBACK_URL;
  }
  const protoHeader = req.headers["x-forwarded-proto"];
  const protocol = protoHeader ? String(protoHeader).split(",")[0].trim() : req.protocol;
  return `${protocol}://${req.get("host")}/api/v2/auth/google/callback`;
}

// @desc    Auth user & get token
// @route   POST /api/v2/auth/login
// @access  Public
export const loginUser = async (req, res) => {
  const { email, password } = req.body;

  try {
    const user = await User.findOne({ email });

    if (user && (await user.matchPassword(password))) {
      res.json(formatAuthResponse(user));
    } else {
      res.status(401).json({ message: "Invalid email or password" });
    }
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Register a new user
// @route   POST /api/v2/auth/register
// @access  Public
export const registerUser = async (req, res) => {
  const { full_name, email, studentId, password } = req.body;

  try {
    const userExists = await User.findOne({ email });

    if (userExists) {
      res.status(400).json({ message: "User already exists" });
      return;
    }

    const user = await User.create({
      full_name,
      email,
      studentId,
      password,
    });

    if (user) {
      res.status(201).json(formatAuthResponse(user));
    } else {
      res.status(400).json({ message: "Invalid user data" });
    }
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Get user profile
// @route   GET /api/v2/auth/profile
// @access  Private
export const getUserProfile = async (req, res) => {
  try {
    const user = await User.findById(req.user._id);

    if (user) {
      res.json({
        _id: user._id,
        full_name: user.full_name,
        email: user.email,
        studentId: user.studentId,
        profileImage: user.profileImage,
        progress: user.progress,
        role: user.role,
      });
    } else {
      res.status(404).json({ message: "User not found" });
    }
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Update user progress
// @route   PUT /api/v2/auth/progress
// @access  Private
export const updateUserProgress = async (req, res) => {
  try {
    const user = await User.findById(req.user._id);

    if (user) {
      user.progress = req.body.progress || user.progress;
      user.markModified("progress");
      await user.save();
      res.json({ message: "Progress updated successfully", progress: user.progress });
    } else {
      res.status(404).json({ message: "User not found" });
    }
  } catch (error) {
    console.error("❌ Error in updateUserProgress:", error);
    res.status(500).json({ message: error.message });
  }
};

// @desc    Login or Register with Google (Web popup flow)
// @route   POST /api/v2/auth/google
// @access  Public
export const googleLogin = async (req, res) => {
  const { token, userInfo } = req.body;

  try {
    let googleUser = userInfo;

    if (!googleUser) {
      const response = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { Authorization: `Bearer ${token}` },
      });
      googleUser = await response.json();
    }

    if (!googleUser || !googleUser.email) {
      return res.status(400).json({ message: "Invalid Google token" });
    }

    const { user, isNew } = await findOrCreateGoogleUser(googleUser);
    res.status(isNew ? 201 : 200).json(formatAuthResponse(user));
  } catch (error) {
    console.error("Google Auth Error:", error);
    res.status(500).json({ message: "Google authentication failed" });
  }
};

// @desc    Start Google OAuth flow in system browser for Capacitor APK
// @route   GET /api/v2/auth/google/mobile
// @access  Public
export const googleMobileStart = (req, res) => {
  try {
    if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
      return res.status(500).json({ message: "Google OAuth credentials are not configured on server" });
    }

    const redirectUri = getGoogleCallbackUri(req);
    const oauth2Client = new OAuth2Client(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET,
      redirectUri
    );

    const authUrl = oauth2Client.generateAuthUrl({
      access_type: "online",
      scope: ["openid", "email", "profile"],
      prompt: "select_account",
    });

    return res.redirect(authUrl);
  } catch (error) {
    console.error("Google Mobile OAuth Start Error:", error);
    return res.status(500).json({ message: "Failed to initiate Google login" });
  }
};

// @desc    Handle Google OAuth callback and redirect back into Capacitor APK
// @route   GET /api/v2/auth/google/callback
// @access  Public
export const googleMobileCallback = async (req, res) => {
  const sendDeepLinkPage = (deepLink, titleText) => {
    const safeLink = deepLink.replace(/"/g, "&quot;");
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.send(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>NexaLearn Login</title>
    <style>
      body{font-family:sans-serif;background:#fdf7e9;color:#0b2b24;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center}
      .card{background:#fff;padding:32px;border-radius:24px;box-shadow:0 12px 32px rgba(11,43,36,.12);max-width:360px;width:100%}
      .btn{display:inline-block;margin-top:20px;padding:14px 24px;background:#0b2b24;color:#d1e8c4;text-decoration:none;border-radius:999px;font-weight:700}
    </style>
  </head>
  <body>
    <div class="card">
      <h2>${titleText}</h2>
      <p>Returning to NexaLearn app...</p>
      <a class="btn" href="${safeLink}">Open NexaLearn</a>
    </div>
    <script>
      window.location.replace(${JSON.stringify(deepLink)});
    </script>
  </body>
</html>`);
  };

  try {
    const { code, error } = req.query;

    if (error || !code) {
      return sendDeepLinkPage(
        `app.nexalearn.bca://google-auth?error=${encodeURIComponent(error || "cancelled")}`,
        "Google Login Cancelled"
      );
    }

    const redirectUri = getGoogleCallbackUri(req);
    const oauth2Client = new OAuth2Client(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET,
      redirectUri
    );

    const { tokens } = await oauth2Client.getToken(String(code));
    let googleUser = null;

    if (tokens.id_token) {
      const ticket = await oauth2Client.verifyIdToken({
        idToken: tokens.id_token,
        audience: process.env.GOOGLE_CLIENT_ID,
      });
      const payload = ticket.getPayload();
      if (payload?.email) {
        googleUser = {
          email: payload.email,
          name: payload.name,
          picture: payload.picture,
        };
      }
    }

    if (!googleUser && tokens.access_token) {
      const response = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      });
      googleUser = await response.json();
    }

    if (!googleUser?.email) {
      return sendDeepLinkPage(
        "app.nexalearn.bca://google-auth?error=invalid_google_account",
        "Login Failed"
      );
    }

    const { user } = await findOrCreateGoogleUser(googleUser);
    const jwtToken = generateToken(user._id);

    return sendDeepLinkPage(
      `app.nexalearn.bca://google-auth?token=${encodeURIComponent(jwtToken)}`,
      "Login Successful!"
    );
  } catch (err) {
    console.error("Google Mobile Callback Error:", err);
    return sendDeepLinkPage(
      `app.nexalearn.bca://google-auth?error=${encodeURIComponent("auth_failed")}`,
      "Login Failed"
    );
  }
};
