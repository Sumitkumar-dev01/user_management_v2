import { createBrowserRouter, Link } from "react-router-dom";
import { HomePage } from "../pages/HomePage";

export const router = createBrowserRouter([
  { path: "/", element: <HomePage /> },
  {
    path: "*",
    element: (
      <main className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="text-2xl font-semibold">Page not found</h1>
        <Link className="mt-4 inline-block underline" to="/">Back to home</Link>
      </main>
    ),
  },
]);
