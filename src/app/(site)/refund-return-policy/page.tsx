import PolicyView from "@/views/policy-view";

export const metadata = {
  title: "Refund & Return Policy | Fashion Time",
  description: "Review return eligibility, refund requirements and how to start a return at Fashion Time.",
};

export default function Page() {
  return <PolicyView slug="refund-return-policy" />;
}
