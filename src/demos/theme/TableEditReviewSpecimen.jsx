import React, {useEffect, useRef, useState} from 'react';
import TableEditReview from '../../components/TableEditReview.jsx';
import Button from '../../components/Button.jsx';
import Typography from '../../components/Typography.jsx';

// Independently authored sample lifecycle. The short delay demonstrates a save;
// it is never used as evidence that a real producer operation has succeeded.
export default function TableEditReviewSpecimen({state = 'Default'}) {
    const initialPhase = state === 'Changes Applying' ? 'pending' : state === 'Changes Applied Successfully' ? 'succeeded' : 'idle';
    const [phase, setPhase] = useState(initialPhase);
    const [changeCount, setChangeCount] = useState(initialPhase === 'succeeded' ? 0 : 3);
    const saveTimer = useRef(null);
    useEffect(() => () => clearTimeout(saveTimer.current), []);
    const replay = () => {
        clearTimeout(saveTimer.current);
        setChangeCount(3);
        setPhase('idle');
    };
    const apply = () => {
        setPhase('pending');
        saveTimer.current = setTimeout(() => {
            setChangeCount(0);
            setPhase('succeeded');
        }, 1200);
    };
    return <div className="catalog-edit-review-example catalog-full">
        <div className="forge-list-page-review" style={{minHeight: 240}}>
            <TableEditReview changeCount={changeCount} phase={phase}
                onRevert={() => setChangeCount(0)} onApply={apply}/>
        </div>
        <div className="catalog-stack">
            <Typography typeRole="body">Apply changes runs a sample save in this same bar. Success stays visible for 4 seconds.</Typography>
            <Button variant="ghost" onClick={replay}>Replay interaction</Button>
        </div>
    </div>;
}
