import "./globals.css";

export const metadata = {
  title: "Commit Studio",
  description: "Turn a project zip into a clean, well-ordered GitHub history.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
