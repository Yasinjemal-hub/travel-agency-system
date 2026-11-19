import { Button, Result } from 'antd';
import { Link } from 'react-router-dom';

export default function Forbidden({ message = 'You do not have access to this page.' }: { message?: string }) {
  return (
    <Result
      status="403"
      title="Not allowed"
      subTitle={message}
      extra={
        <Link to="/customers">
          <Button type="primary">Back to customers</Button>
        </Link>
      }
    />
  );
}
